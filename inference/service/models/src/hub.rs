//! The model hubs Magnitude downloads from, behind one repository type.
//!
//! A catalog source names the hub that publishes it. Hugging Face keeps using the `hf-hub` crate
//! exactly as before; ModelScope speaks its own API, where a revision's file listing carries each
//! file's size and SHA-256 and every file downloads from `/api/v1/models/{repository}/repo`.
//!
//! One type with two implementations, so the transfer, verification and resume machinery never
//! learns which hub it is talking to.

use std::ops::Range;
use std::path::Path;
use std::pin::Pin;

use bytes::Bytes;
use futures_util::{Stream, StreamExt};
use serde::Deserialize;

use crate::hugging_face::{
    PROXY_AUTH_REQUIRED_MESSAGE, is_proxy_auth_reqwest_error, revision_metadata_url,
};

/// ModelScope's public site, which serves both its API and its file downloads.
pub(crate) const MODELSCOPE_ENDPOINT: &str = "https://modelscope.cn";

/// The hub a repository is published on, as a catalog source declares it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, serde::Deserialize)]
pub(crate) enum HubSource {
    #[serde(rename = "modelscope")]
    ModelScope,
    #[serde(rename = "huggingFace")]
    HuggingFace,
}

impl Default for HubSource {
    /// A source that names no hub is published on ModelScope; the catalog names Hugging Face only
    /// where there is no byte-identical ModelScope mirror (a lock written for one hub cannot be
    /// fetched from the other).
    fn default() -> Self {
        Self::ModelScope
    }
}

impl HubRepository {
    /// ModelScope's own description of this repository; Hugging Face's arrives with its revision.
    pub(crate) async fn detail(&self) -> Result<HubRepositoryDetail, HubError> {
        match self.source {
            HubSource::ModelScope => model_scope_detail(&self.http, self.token.as_deref(), &self.repository).await,
            HubSource::HuggingFace => Err(HubError::Request {
                context: format!(
                    "{} is read from Hugging Face, which describes it with its revision",
                    self.repository
                ),
            }),
        }
    }
}

impl HubSource {
    /// The branch a repository is read from when a lock names no commit.
    pub(crate) fn default_branch(self) -> &'static str {
        match self {
            Self::ModelScope => "master",
            Self::HuggingFace => "main",
        }
    }

    /// Whether a revision names immutable content: Hugging Face resolves full commit ids, ModelScope
    /// the shorter commit ids its file listing reports.
    pub(crate) fn is_pinned_revision(self, value: &str) -> bool {
        let hex = value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte));
        match self {
            Self::HuggingFace => (40..=64).contains(&value.len()) && hex,
            Self::ModelScope => (7..=64).contains(&value.len()) && hex,
        }
    }
}

/// Where a search looks first, and where a repository the catalog does not name comes from.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize)]
pub enum HubPreference {
    /// ModelScope, and Hugging Face when ModelScope cannot answer.
    #[serde(rename = "auto")]
    Auto,
    #[serde(rename = "modelscope")]
    ModelScope,
    #[serde(rename = "huggingFace")]
    HuggingFace,
}

impl Default for HubPreference {
    fn default() -> Self {
        Self::Auto
    }
}

impl HubPreference {
    /// The hub a search asks, when it asks one at all.
    pub(crate) fn search_source(self) -> Option<HubSource> {
        match self {
            Self::Auto | Self::ModelScope => Some(HubSource::ModelScope),
            Self::HuggingFace => Some(HubSource::HuggingFace),
        }
    }

    /// Whether the other hub is asked when this one cannot answer.
    pub(crate) fn falls_back(self) -> bool {
        matches!(self, Self::Auto)
    }

    /// The hub a repository the catalog does not name is read from.
    pub(crate) fn unlisted(self) -> HubSource {
        match self {
            Self::Auto | Self::ModelScope => HubSource::ModelScope,
            Self::HuggingFace => HubSource::HuggingFace,
        }
    }
}

/// One repository on one hub: the handle the transfer path addresses.
#[derive(Clone)]
pub(crate) struct HubRepository {
    source: HubSource,
    /// Its `owner/name`, which is the same identity on both hubs.
    repository: String,
    /// The endpoint it is read from, which a caller may have pointed elsewhere.
    endpoint: String,
    /// The client its requests go through, and the credential they present.
    http: reqwest::Client,
    token: Option<String>,
    /// Hugging Face's own handle, through which its transfers and file metadata are read.
    hugging_face: Option<hf_hub::HFRepository<hf_hub::RepoTypeModel>>,
}

impl std::fmt::Debug for HubRepository {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("HubRepository")
            .field("source", &self.source)
            .field("repository", &self.repository)
            .finish()
    }
}

impl HubRepository {
    pub(crate) fn on_hugging_face(
        repo: hf_hub::HFRepository<hf_hub::RepoTypeModel>,
        http: reqwest::Client,
        token: Option<String>,
    ) -> Self {
        Self {
            source: HubSource::HuggingFace,
            endpoint: repo.client().endpoint().to_owned(),
            repository: repo.repo_path(),
            http,
            token,
            hugging_face: Some(repo),
        }
    }

    pub(crate) fn on_model_scope(
        repository: String,
        http: reqwest::Client,
        token: Option<String>,
    ) -> Self {
        Self {
            source: HubSource::ModelScope,
            endpoint: MODELSCOPE_ENDPOINT.to_owned(),
            repository,
            http,
            token,
            hugging_face: None,
        }
    }

    /// Whether requests present a credential, which tells a refusal apart from a restriction.
    pub(crate) fn is_credentialed(&self) -> bool {
        self.token.is_some()
    }

    pub(crate) fn source(&self) -> HubSource {
        self.source
    }

    /// The Hugging Face handle, when this repository is Hugging Face's.
    pub(crate) fn hugging_face(&self) -> Option<&hf_hub::HFRepository<hf_hub::RepoTypeModel>> {
        self.hugging_face.as_ref()
    }

    /// The repository's own path, which names its directory in the hub cache.
    pub(crate) fn repo_path(&self) -> String {
        self.repository.clone()
    }

    /// The repository's files at `revision`, and the commit it resolved to.
    pub(crate) async fn revision(&self, revision: &str) -> Result<HubRevision, HubError> {
        match self.source {
            HubSource::HuggingFace => {
                hugging_face_revision(&self.http, self.token.as_deref(), &self.endpoint, &self.repository, revision)
                    .await
            }
            HubSource::ModelScope => {
                model_scope_revision(&self.http, self.token.as_deref(), &self.repository, revision).await
            }
        }
    }

    /// One file's bytes from `range`, streamed as they arrive. The length is what the hub reports,
    /// when it reports one.
    pub(crate) async fn open(
        &self,
        path: &Path,
        revision: &str,
        range: Range<u64>,
    ) -> Result<(Option<u64>, HubChunks), HubError> {
        match (&self.hugging_face, self.source) {
            (Some(repo), HubSource::HuggingFace) => hugging_face_open(repo, path, revision, range).await,
            _ => {
                model_scope_open(
                    &self.http,
                    self.token.as_deref(),
                    &self.repository,
                    path,
                    revision,
                    range,
                )
                .await
            }
        }
    }
}

/// A revision's content: the commit it resolved to and every file it holds.
#[derive(Debug, Clone)]
pub(crate) struct HubRevision {
    pub(crate) commit: String,
    pub(crate) files: Vec<HubFile>,
}

/// One file at a revision.
#[derive(Debug, Clone)]
pub(crate) struct HubFile {
    pub(crate) path: String,
    pub(crate) size: u64,
    /// The hash the hub publishes for its content, when it publishes one.
    pub(crate) sha256: Option<String>,
}

/// A hub transfer's chunks: the source's bytes, or the failure that ended it.
pub(crate) type HubChunks = Pin<Box<dyn Stream<Item = Result<Bytes, HubError>> + Send>>;

/// A hub failure, in the shapes the download path decides retry and credential behaviour from.
#[derive(Debug)]
pub(crate) enum HubError {
    ProxyAuthenticationRequired { context: String },
    AuthRequired { context: String },
    Forbidden { context: String },
    RepoNotFound { context: String },
    RevisionNotFound { context: String },
    EntryNotFound { context: String },
    RateLimited { context: String },
    Request { context: String },
    Http { context: String },
    MalformedResponse { context: String },
    Io(std::io::Error),
}

impl HubError {
    pub(crate) fn message(&self) -> String {
        match self {
            Self::ProxyAuthenticationRequired { context }
            | Self::AuthRequired { context }
            | Self::Forbidden { context }
            | Self::RepoNotFound { context }
            | Self::RevisionNotFound { context }
            | Self::EntryNotFound { context }
            | Self::RateLimited { context }
            | Self::Request { context }
            | Self::Http { context }
            | Self::MalformedResponse { context } => context.clone(),
            Self::Io(error) => error.to_string(),
        }
    }
}

impl std::fmt::Display for HubError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.message())
    }
}

impl From<hf_hub::HFError> for HubError {
    fn from(error: hf_hub::HFError) -> Self {
        use hf_hub::HFError;
        // The hub's own message is what a log and a notice show; the variant only decides what the
        // download path does with it.
        let context = error.to_string();
        match error {
            HFError::Io(error) => Self::Io(error),
            HFError::AuthRequired { .. } => Self::AuthRequired { context },
            HFError::Forbidden { .. } => Self::Forbidden { context },
            HFError::RepoNotFound { .. } => Self::RepoNotFound { context },
            HFError::RevisionNotFound { .. } => Self::RevisionNotFound { context },
            HFError::EntryNotFound { .. } => Self::EntryNotFound { context },
            HFError::RateLimited { .. } => Self::RateLimited { context },
            HFError::Request { .. } => Self::Request { context },
            HFError::Xet { .. } | HFError::Http { .. } => Self::Http { context },
            HFError::MalformedResponse { .. } => Self::MalformedResponse { context },
            _ => Self::Request { context },
        }
    }
}

// ---------------------------------------------------------------------------
// Hugging Face
// ---------------------------------------------------------------------------

/// Hugging Face's repository metadata: the commit a revision resolved to and every sibling.
#[derive(Debug, Deserialize)]
struct HuggingFaceModel {
    sha: Option<String>,
    #[serde(default)]
    siblings: Vec<HuggingFaceSibling>,
}

#[derive(Debug, Deserialize)]
struct HuggingFaceSibling {
    rfilename: String,
    size: Option<u64>,
    lfs: Option<HuggingFaceLfs>,
}

#[derive(Debug, Deserialize)]
struct HuggingFaceLfs {
    sha256: String,
    size: u64,
}

async fn hugging_face_revision(
    http: &reqwest::Client,
    token: Option<&str>,
    endpoint: &str,
    repository: &str,
    revision: &str,
) -> Result<HubRevision, HubError> {
    let url = revision_metadata_url(endpoint, repository, revision)
        .map_err(|context| HubError::Request { context })?;
    let mut request = http.get(url).query(&[("blobs", "true")]);
    if let Some(token) = token {
        request = request.bearer_auth(token);
    }
    let response = request
        .send()
        .await
        .map_err(hugging_face_transport_error)?;
    let status = response.status();
    if !status.is_success() {
        return Err(hugging_face_status_error(status));
    }
    let model: HuggingFaceModel = response.json().await.map_err(hugging_face_transport_error)?;
    let commit = model.sha.ok_or_else(|| HubError::MalformedResponse {
        context: format!("Hugging Face {repository} did not report a commit at {revision}"),
    })?;
    let files = model
        .siblings
        .into_iter()
        .map(|sibling| {
            let (size, sha256) = match sibling.lfs {
                Some(lfs) => (lfs.size, Some(lfs.sha256.to_ascii_lowercase())),
                None => (sibling.size.unwrap_or(0), None),
            };
            HubFile { path: sibling.rfilename, size, sha256 }
        })
        .collect();
    Ok(HubRevision { commit, files })
}

async fn hugging_face_open(
    repo: &hf_hub::HFRepository<hf_hub::RepoTypeModel>,
    path: &Path,
    revision: &str,
    range: Range<u64>,
) -> Result<(Option<u64>, HubChunks), HubError> {
    let request = repo
        .download_file_stream()
        .filename(path.to_string_lossy().into_owned())
        .revision(revision.to_owned())
        .range(range)
        .send();
    let (length, stream) = request.await.map_err(HubError::from)?;
    let chunks: HubChunks = Box::pin(stream.map(|chunk| chunk.map_err(HubError::from)));
    Ok((length, chunks))
}

fn hugging_face_status_error(status: reqwest::StatusCode) -> HubError {
    let context = format!("Hugging Face repository metadata returned HTTP {status}");
    match status.as_u16() {
        401 => HubError::AuthRequired { context },
        403 => HubError::Forbidden { context },
        404 => HubError::RevisionNotFound { context },
        407 => HubError::ProxyAuthenticationRequired { context },
        429 => HubError::RateLimited { context },
        code if (500..600).contains(&code) => HubError::Http { context },
        _ => HubError::Request { context },
    }
}

fn hugging_face_transport_error(error: reqwest::Error) -> HubError {
    if is_proxy_auth_reqwest_error(&error) {
        return HubError::ProxyAuthenticationRequired {
            context: PROXY_AUTH_REQUIRED_MESSAGE.to_owned(),
        };
    }
    if error.is_decode() || error.is_body() {
        return HubError::MalformedResponse {
            context: error.to_string(),
        };
    }
    HubError::Http {
        context: error.to_string(),
    }
}

/// What ModelScope says about a repository besides its files: whether it is gated or private, how
/// it is used, and what it grants.
#[derive(Debug, Clone, Default)]
pub(crate) struct HubRepositoryDetail {
    pub(crate) gated: bool,
    pub(crate) private: bool,
    pub(crate) downloads: Option<u64>,
    pub(crate) likes: Option<u64>,
    pub(crate) license: Option<String>,
    pub(crate) last_modified: Option<String>,
    pub(crate) tags: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct ModelScopeDetail {
    #[serde(rename = "data")]
    data: Option<ModelScopeDetailData>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "snake_case")]
struct ModelScopeDetailData {
    #[serde(default)]
    gated: bool,
    #[serde(default)]
    private: bool,
    #[serde(default)]
    downloads: Option<u64>,
    #[serde(default)]
    likes: Option<u64>,
    #[serde(default)]
    license: Option<String>,
    #[serde(default)]
    last_modified: Option<String>,
    #[serde(default)]
    tags: Vec<String>,
}

// ---------------------------------------------------------------------------
// ModelScope
// ---------------------------------------------------------------------------

/// ModelScope's file listing at a revision: every file with its size and SHA-256, and the commit
/// the revision resolved to.
#[derive(Debug, Deserialize)]
struct ModelScopeListing {
    #[serde(rename = "Code")]
    code: i64,
    #[serde(rename = "Message", default)]
    message: String,
    #[serde(rename = "Data")]
    data: Option<ModelScopeListingData>,
}

#[derive(Debug, Deserialize)]
struct ModelScopeListingData {
    #[serde(rename = "Files", default)]
    files: Vec<ModelScopeEntry>,
    #[serde(rename = "LatestCommitter")]
    latest_committer: Option<ModelScopeCommit>,
}

#[derive(Debug, Deserialize)]
struct ModelScopeEntry {
    #[serde(rename = "Path")]
    path: String,
    #[serde(rename = "Size", default)]
    size: u64,
    #[serde(rename = "Sha256", default)]
    sha256: Option<String>,
    #[serde(rename = "Type", default)]
    kind: String,
}

#[derive(Debug, Deserialize)]
struct ModelScopeCommit {
    #[serde(rename = "ShortId", default)]
    short_id: String,
}

async fn model_scope_revision(
    http: &reqwest::Client,
    token: Option<&str>,
    repository: &str,
    revision: &str,
) -> Result<HubRevision, HubError> {
    let url = format!(
        "{}/api/v1/models/{repository}/repo/files?Revision={}&Recursive=true",
        MODELSCOPE_ENDPOINT,
        urlencode(revision)
    );
    let mut request = http.get(url);
    if let Some(token) = token {
        request = request.bearer_auth(token);
    }
    let response = request.send().await.map_err(model_scope_transport_error)?;
    let status = response.status();
    let body = response.text().await.map_err(model_scope_transport_error)?;
    if !status.is_success() {
        return Err(model_scope_status_error(status, &body, repository, revision));
    }
    let listing: ModelScopeListing =
        serde_json::from_str(&body).map_err(|error| HubError::MalformedResponse {
            context: format!("ModelScope {repository} listing is not readable: {error}"),
        })?;
    if listing.code != 200 {
        return Err(HubError::Request {
            context: format!(
                "ModelScope {repository} at {revision} returned code {}: {}",
                listing.code, listing.message
            ),
        });
    }
    let data = listing.data.ok_or_else(|| HubError::MalformedResponse {
        context: format!("ModelScope {repository} listing carried no files"),
    })?;
    // A revision that is already a commit resolves to itself; a branch resolves to the commit its
    // listing reports, which is what a pinned lock records.
    let commit = data
        .latest_committer
        .as_ref()
        .map(|commit| commit.short_id.trim().to_owned())
        .filter(|commit| !commit.is_empty())
        .unwrap_or_else(|| revision.to_owned());
    let files = data
        .files
        .into_iter()
        .filter(|entry| entry.kind != "tree")
        .map(|entry| HubFile {
            path: entry.path,
            size: entry.size,
            sha256: entry
                .sha256
                .map(|sha256| sha256.trim().to_ascii_lowercase())
                .filter(|sha256| sha256.len() == 64),
        })
        .collect();
    Ok(HubRevision { commit, files })
}

async fn model_scope_open(
    http: &reqwest::Client,
    token: Option<&str>,
    repository: &str,
    path: &Path,
    revision: &str,
    range: Range<u64>,
) -> Result<(Option<u64>, HubChunks), HubError> {
    let url = format!(
        "{}/api/v1/models/{}/repo?Revision={}&FilePath={}",
        MODELSCOPE_ENDPOINT,
        repository,
        urlencode(revision),
        urlencode(&path.to_string_lossy())
    );
    let mut request = http
        .get(url)
        .header(reqwest::header::RANGE, format!("bytes={}-{}", range.start, range.end.saturating_sub(1)));
    if let Some(token) = token {
        request = request.bearer_auth(token);
    }
    let response = request.send().await.map_err(model_scope_transport_error)?;
    let status = response.status();
    if !status.is_success() {
        let body = response.text().await.unwrap_or_default();
        return Err(model_scope_status_error(status, &body, repository, revision));
    }
    let length = response
        .headers()
        .get(reqwest::header::CONTENT_LENGTH)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<u64>().ok());
    let chunks: HubChunks =
        Box::pin(response.bytes_stream().map(|chunk| chunk.map_err(model_scope_transport_error)));
    Ok((length, chunks))
}

async fn model_scope_detail(
    http: &reqwest::Client,
    token: Option<&str>,
    repository: &str,
) -> Result<HubRepositoryDetail, HubError> {
    let url = format!("{}/openapi/v1/models/{repository}", MODELSCOPE_ENDPOINT);
    let mut request = http.get(url);
    if let Some(token) = token {
        request = request.bearer_auth(token);
    }
    let response = request.send().await.map_err(model_scope_transport_error)?;
    let status = response.status();
    let body = response.text().await.map_err(model_scope_transport_error)?;
    if !status.is_success() {
        return Err(model_scope_status_error(status, &body, repository, "detail"));
    }
    let detail: ModelScopeDetail =
        serde_json::from_str(&body).map_err(|error| HubError::MalformedResponse {
            context: format!("ModelScope {repository} detail is not readable: {error}"),
        })?;
    let data = detail.data.ok_or_else(|| HubError::MalformedResponse {
        context: format!("ModelScope {repository} detail carried no data"),
    })?;
    Ok(HubRepositoryDetail {
        gated: data.gated,
        private: data.private,
        downloads: data.downloads,
        likes: data.likes,
        license: data.license.filter(|license| !license.is_empty()),
        last_modified: data.last_modified,
        tags: data.tags,
    })
}

fn model_scope_status_error(
    status: reqwest::StatusCode,
    body: &str,
    repository: &str,
    revision: &str,
) -> HubError {
    let message = serde_json::from_str::<ModelScopeListing>(body)
        .ok()
        .map(|listing| listing.message)
        .filter(|message| !message.is_empty())
        .unwrap_or_else(|| body.chars().take(200).collect());
    let context = format!("ModelScope {repository} at {revision} returned HTTP {status}: {message}");
    match status.as_u16() {
        401 => HubError::AuthRequired { context },
        403 => HubError::Forbidden { context },
        404 => HubError::RepoNotFound { context },
        407 => HubError::ProxyAuthenticationRequired { context },
        429 => HubError::RateLimited { context },
        code if (500..600).contains(&code) => HubError::Http { context },
        _ => HubError::Request { context },
    }
}

fn model_scope_transport_error(error: reqwest::Error) -> HubError {
    if is_proxy_auth_reqwest_error(&error) {
        return HubError::ProxyAuthenticationRequired {
            context: PROXY_AUTH_REQUIRED_MESSAGE.to_owned(),
        };
    }
    if error.is_decode() || error.is_body() {
        return HubError::MalformedResponse {
            context: error.to_string(),
        };
    }
    HubError::Http {
        context: error.to_string(),
    }
}

/// The SHA-256 of a file's content, in the hex the hubs publish.
#[cfg(test)]
fn hex_sha256(bytes: &[u8]) -> String {
    use sha2::Digest;
    sha2::Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

impl HubSource {
    /// The URL one file is read from at a revision: a path on Hugging Face, a query on ModelScope.
    pub(crate) fn file_url(
        self,
        endpoint: &str,
        repository: &str,
        revision: &str,
        path: &Path,
    ) -> Result<reqwest::Url, HubError> {
        let invalid = |context: String| HubError::Request { context };
        let mut url = reqwest::Url::parse(endpoint)
            .map_err(|error| invalid(format!("invalid hub endpoint: {error}")))?;
        match self {
            Self::HuggingFace => {
                {
                    let mut segments = url
                        .path_segments_mut()
                        .map_err(|()| invalid("invalid hub endpoint".to_owned()))?;
                    segments.pop_if_empty();
                    for segment in repository.split('/') {
                        segments.push(segment);
                    }
                    segments.push("resolve").push(revision);
                    for segment in path.iter() {
                        segments.push(&segment.to_string_lossy());
                    }
                }
                Ok(url)
            }
            Self::ModelScope => {
                {
                    let mut segments = url
                        .path_segments_mut()
                        .map_err(|()| invalid("invalid hub endpoint".to_owned()))?;
                    segments.pop_if_empty().push("api").push("v1").push("models");
                    for segment in repository.split('/') {
                        segments.push(segment);
                    }
                    segments.push("repo");
                }
                url.query_pairs_mut()
                    .append_pair("Revision", revision)
                    .append_pair("FilePath", &path.to_string_lossy());
                Ok(url)
            }
        }
    }
}

/// A revision and a path, escaped for a query string.
fn urlencode(value: &str) -> String {
    let mut encoded = String::with_capacity(value.len());
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => encoded.push(byte as char),
            _ => encoded.push_str(&format!("%{byte:02X}")),
        }
    }
    encoded
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_hugging_face_revision_is_a_full_commit_and_a_model_scope_one_its_shorter_id() {
        let commit = "b3f2ae5d73cd3c91bf40e8ba752c648aa05dffdf";
        assert!(HubSource::HuggingFace.is_pinned_revision(commit));
        assert!(HubSource::ModelScope.is_pinned_revision(commit));
        assert!(!HubSource::HuggingFace.is_pinned_revision("7cf49274"));
        assert!(HubSource::ModelScope.is_pinned_revision("7cf49274"));
        assert!(!HubSource::ModelScope.is_pinned_revision("master"));
        assert!(!HubSource::ModelScope.is_pinned_revision("0123456z"));
    }

    #[test]
    fn a_revision_and_a_path_are_escaped_for_a_query_string() {
        assert_eq!(urlencode("master"), "master");
        assert_eq!(urlencode("BF16/model-00001-of-00002.gguf"), "BF16%2Fmodel-00001-of-00002.gguf");
        assert_eq!(urlencode("a b"), "a%20b");
    }

    #[test]
    fn a_model_scope_listing_names_its_files_and_commit() {
        let listing: ModelScopeListing = serde_json::from_str(
            r#"{"Code":200,"Data":{"Files":[
                {"Path":"config.json","Size":728,"Sha256":"088e25d6bceaa8943f4f292006210358292349cc36e7578f80c62fce75535f46","Type":"blob"},
                {"Path":"BF16","Size":0,"Type":"tree"}
            ],"LatestCommitter":{"ShortId":"7cf49274","Message":"Update"}}}"#,
        )
        .expect("listing");
        let data = listing.data.expect("data");
        assert_eq!(data.latest_committer.as_ref().map(|commit| commit.short_id.as_str()), Some("7cf49274"));
        let files: Vec<_> = data.files.into_iter().filter(|entry| entry.kind != "tree").collect();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].path, "config.json");
        assert_eq!(files[0].size, 728);
        assert!(files[0].sha256.as_deref().is_some_and(|sha256| sha256.len() == 64));
    }

    /// The live API, read the way acquisition reads it: the revision's listing, then a file's
    /// bytes, verified against the SHA-256 the listing published. Ignored so the suite stays
    /// offline; run it with
    /// `cargo test -p magnitude-service-models --lib live_model_scope -- --ignored --nocapture`.
    #[tokio::test]
    #[ignore = "reads the live ModelScope API"]
    async fn live_model_scope_serves_the_content_its_listing_promises() {
        let http = crate::inventory::build_metadata_http_client().expect("http client");
        let repo = HubRepository::on_model_scope("unsloth/Qwen3.8-27B-GGUF".to_owned(), http.clone(), None);
        let revision = repo.revision("master").await.expect("revision");
        println!(
            "revision master -> commit {} ({} files)",
            revision.commit,
            revision.files.len()
        );
        assert!(HubSource::ModelScope.is_pinned_revision(&revision.commit));

        let file = revision
            .files
            .iter()
            .find(|file| file.path == "config.json")
            .expect("config.json is listed");
        println!("config.json: {} bytes, sha256 {:?}", file.size, file.sha256);

        let (length, mut chunks) = repo
            .open(Path::new("config.json"), &revision.commit, 0..file.size)
            .await
            .expect("open");
        let mut bytes = Vec::new();
        while let Some(chunk) = chunks.next().await {
            bytes.extend_from_slice(&chunk.expect("chunk"));
        }
        println!("read {} bytes (declared length {length:?})", bytes.len());
        assert_eq!(bytes.len() as u64, file.size);
        assert_eq!(
            Some(hex_sha256(&bytes)),
            file.sha256.clone().map(|sha256| sha256.to_ascii_lowercase())
        );

        // The commit it resolved to is what the lock records, so that pin lists the same file.
        let pinned = repo
            .revision(&revision.commit)
            .await
            .expect("pinned revision");
        let pinned_file = pinned
            .files
            .iter()
            .find(|file| file.path == "config.json")
            .expect("config.json at the pinned commit");
        assert_eq!(pinned_file.sha256, file.sha256);
        println!("pinned {} lists the same content", revision.commit);
    }

    /// A GGUF header's first bytes, read from ModelScope in one ranged request that redirects to
    /// the object store, which is how acquisition reads a ModelScope repository's headers.
    #[tokio::test]
    #[ignore = "reads the live ModelScope API"]
    async fn live_model_scope_serves_a_gguf_header_range() {
        let http = crate::inventory::build_metadata_http_client().expect("http client");
        let repository = "ISTA-DASLab/Qwen3.8-27B-GSQ-RCO-GGUF";
        let repo = HubRepository::on_model_scope(repository.to_owned(), http.clone(), None);
        let revision = repo.revision("master").await.expect("revision");
        let file = revision
            .files
            .iter()
            .find(|file| file.path.ends_with(".gguf"))
            .expect("a gguf");
        println!("{} at {}: {} bytes", file.path, revision.commit, file.size);

        let url = HubSource::ModelScope
            .file_url(
                MODELSCOPE_ENDPOINT,
                repository,
                &revision.commit,
                Path::new(&file.path),
            )
            .expect("url");
        let mut remote = crate::preview::RemoteRanges::new(
            &http,
            None,
            HubSource::ModelScope,
            MODELSCOPE_ENDPOINT,
            repository,
            &revision.commit,
            Path::new(&file.path),
            file.size,
        )
        .expect("remote");
        let head = remote.read(0, 4).await.expect("range read");
        println!("first bytes: {:?}", String::from_utf8_lossy(&head));
        assert_eq!(&head, b"GGUF");
    }

    /// What ModelScope says about a repository, which a snapshot carries beside its files.
    #[tokio::test]
    #[ignore = "reads the live ModelScope API"]
    async fn live_model_scope_describes_a_repository() {
        let http = crate::inventory::build_metadata_http_client().expect("http client");
        let repo = HubRepository::on_model_scope("unsloth/GLM-5.3-Flash-GGUF".to_owned(), http, None);
        let detail = repo.detail().await.expect("detail");
        println!(
            "gated={} private={} downloads={:?} likes={:?} license={:?} last_modified={:?} tags={}",
            detail.gated,
            detail.private,
            detail.downloads,
            detail.likes,
            detail.license,
            detail.last_modified,
            detail.tags.len()
        );
        assert!(detail.downloads.is_some_and(|downloads| downloads > 0));
        assert!(detail.last_modified.is_some());
        assert!(!detail.tags.is_empty());
    }

    #[test]
    fn a_hub_failure_reads_as_the_message_the_hub_gave() {
        let error = model_scope_status_error(
            reqwest::StatusCode::NOT_FOUND,
            r#"{"Code":10010205001,"Message":"获取模型信息失败，信息：record not found","Success":false}"#,
            "owner/repo",
            "master",
        );
        assert!(matches!(error, HubError::RepoNotFound { .. }));
        assert!(error.to_string().contains("record not found"));
    }
}
