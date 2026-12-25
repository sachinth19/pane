//! Pane's search language, like Windows' search box with a little of Everything:
//!
//!   report                words: in the name (all of them; * and ? are wildcards)
//!   "annual report"       an exact phrase
//!   kind:pdf  ext:docx    kind (picture, video, music, document, pdf, spreadsheet, presentation,
//!                         archive, app, code, folder, file) or extension (ext:jpg;png)
//!   size:>10mb  size:large  size:1mb..50mb  size:empty
//!   date:today  modified:lastweek  created:2025  date:>2026-03-01  date:2026-01..2026-06
//!   tag:red  in:Downloads  name:invoice  type:folder
//!   regex:^IMG_\d+  or  /^IMG_\d+/     a regular expression on the name
//!   content:"some text"   inside files (Spotlight)
//!   a b = both · a | b  or  a OR b = either · -a  !a  NOT a = without
//!
//! Matching is case-insensitive.

use regex::Regex;
use std::cell::OnceCell;
use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone)]
enum Cmp {
    Gt(f64),
    Lt(f64),
    Range(f64, f64),
}

impl Cmp {
    fn test(&self, v: f64) -> bool {
        match self {
            Cmp::Gt(x) => v > *x,
            Cmp::Lt(x) => v < *x,
            Cmp::Range(a, b) => v >= *a && v < *b,
        }
    }
}

#[derive(Debug, Clone)]
enum Test {
    Name(String),
    Glob(Vec<char>),
    Regex(Regex),
    Ext(Vec<String>),
    Kind(&'static [&'static str]),
    Folder,
    File,
    Size(Cmp),
    /// seconds since 1970; `created` chooses the date
    Date { created: bool, cmp: Cmp },
    Tag(String),
    In(String),
    Content(String),
    /// matches nothing (an unknown keyword value)
    Never,
}

#[derive(Debug, Clone)]
struct Term {
    neg: bool,
    test: Test,
}

/// A parsed search: any of the groups (OR), each needing all of its terms (AND).
#[derive(Debug, Clone, Default)]
pub struct Query {
    groups: Vec<Vec<Term>>,
}

pub(crate) const PICTURE: &[&str] = &["jpg", "jpeg", "png", "heic", "heif", "gif", "webp", "tiff", "tif", "bmp", "svg", "raw", "cr2", "nef", "arw", "dng", "psd", "ico"];
pub(crate) const VIDEO: &[&str] = &["mp4", "mov", "m4v", "mkv", "avi", "webm", "wmv", "flv", "mpg", "mpeg", "3gp"];
pub(crate) const MUSIC: &[&str] = &["mp3", "m4a", "wav", "aac", "flac", "aiff", "aif", "ogg", "opus", "wma", "alac"];
const DOCUMENT: &[&str] = &["pdf", "doc", "docx", "txt", "rtf", "md", "pages", "odt", "xls", "xlsx", "csv", "numbers", "ods", "ppt", "pptx", "key", "odp", "epub", "tex"];
const PDF: &[&str] = &["pdf"];
const SHEET: &[&str] = &["xls", "xlsx", "csv", "numbers", "ods", "tsv"];
const SLIDES: &[&str] = &["ppt", "pptx", "key", "odp"];
const ARCHIVE: &[&str] = &["zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "xz", "zst", "iso", "dmg", "jar", "cab", "pkg"];
const APP: &[&str] = &["app"];
const CODE: &[&str] = &["js", "ts", "tsx", "jsx", "py", "rs", "go", "java", "kt", "swift", "c", "h", "cpp", "hpp", "cs", "rb", "php", "html", "css", "scss", "json", "yaml", "yml", "toml", "sh", "zsh", "sql", "lua", "r", "m", "mm", "vue", "svelte", "xml"];

fn kind_list(v: &str) -> Option<Test> {
    Some(Test::Kind(match v {
        "picture" | "pictures" | "image" | "images" | "photo" | "photos" | "pic" => PICTURE,
        "video" | "videos" | "movie" | "movies" => VIDEO,
        "music" | "audio" | "song" | "songs" | "sound" => MUSIC,
        "document" | "documents" | "doc" | "docs" => DOCUMENT,
        "pdf" | "pdfs" => PDF,
        "spreadsheet" | "spreadsheets" | "sheet" | "sheets" | "excel" => SHEET,
        "presentation" | "presentations" | "slides" | "powerpoint" => SLIDES,
        "archive" | "archives" | "zip" | "compressed" => ARCHIVE,
        "app" | "apps" | "application" | "applications" | "program" | "programs" => APP,
        "code" | "source" | "script" | "scripts" => CODE,
        "folder" | "folders" | "dir" | "directory" => return Some(Test::Folder),
        "file" | "files" => return Some(Test::File),
        _ => return None,
    }))
}

fn parse_bytes(s: &str) -> Option<f64> {
    let s = s.trim().to_lowercase();
    let split = s.find(|c: char| !(c.is_ascii_digit() || c == '.')).unwrap_or(s.len());
    let (num, unit) = s.split_at(split);
    let n: f64 = num.parse().ok()?;
    let mult = match unit.trim() {
        "" | "b" => 1.0,
        "k" | "kb" => 1024.0,
        "m" | "mb" => 1024.0 * 1024.0,
        "g" | "gb" => 1024.0 * 1024.0 * 1024.0,
        "t" | "tb" => 1024f64.powi(4),
        _ => return None,
    };
    Some(n * mult)
}

fn size_cmp(v: &str) -> Option<Cmp> {
    const K: f64 = 1024.0;
    const M: f64 = K * K;
    const G: f64 = M * K;
    Some(match v {
        // Windows' size names
        "empty" => Cmp::Range(0.0, 1.0),
        "tiny" => Cmp::Range(0.0, 16.0 * K),
        "small" => Cmp::Range(16.0 * K, M),
        "medium" => Cmp::Range(M, 128.0 * M),
        "large" => Cmp::Range(128.0 * M, G),
        "huge" => Cmp::Range(G, 4.0 * G),
        "gigantic" => Cmp::Gt(4.0 * G),
        _ => {
            if let Some(x) = v.strip_prefix(">=").or_else(|| v.strip_prefix('>')) {
                Cmp::Gt(parse_bytes(x)?)
            } else if let Some(x) = v.strip_prefix("<=").or_else(|| v.strip_prefix('<')) {
                Cmp::Lt(parse_bytes(x)?)
            } else if let Some((a, b)) = v.split_once("..") {
                Cmp::Range(parse_bytes(a)?, parse_bytes(b)?)
            } else {
                // "10mb": within 10% of it
                let n = parse_bytes(v)?;
                Cmp::Range(n * 0.9, n * 1.1 + 1.0)
            }
        }
    })
}

/// Local midnight of a date, in seconds since 1970.
fn local_midnight(y: i32, m: u32, d: u32) -> f64 {
    // SAFETY: mktime reads and normalises the struct we pass.
    unsafe {
        let mut tm: libc::tm = std::mem::zeroed();
        tm.tm_year = y - 1900;
        tm.tm_mon = m as i32 - 1;
        tm.tm_mday = d as i32;
        tm.tm_isdst = -1;
        libc::mktime(&mut tm) as f64
    }
}

fn today() -> (i32, u32, u32, u32) {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
    // SAFETY: localtime_r fills the struct we pass.
    unsafe {
        let t = now as libc::time_t;
        let mut tm: libc::tm = std::mem::zeroed();
        libc::localtime_r(&t, &mut tm);
        (tm.tm_year + 1900, tm.tm_mon as u32 + 1, tm.tm_mday as u32, tm.tm_wday as u32)
    }
}

/// "2026", "2026-03" or "2026-03-14" -> the start and end of that period.
fn period(s: &str) -> Option<(f64, f64)> {
    let parts: Vec<&str> = s.split(['-', '/', '.']).collect();
    let y: i32 = parts.first()?.parse().ok().filter(|y| (1970..3000).contains(y))?;
    match parts.len() {
        1 => Some((local_midnight(y, 1, 1), local_midnight(y + 1, 1, 1))),
        2 => {
            let m: u32 = parts[1].parse().ok().filter(|m| (1..=12).contains(m))?;
            Some((local_midnight(y, m, 1), local_midnight(y, m + 1, 1)))
        }
        3 => {
            let m: u32 = parts[1].parse().ok().filter(|m| (1..=12).contains(m))?;
            let d: u32 = parts[2].parse().ok().filter(|d| (1..=31).contains(d))?;
            Some((local_midnight(y, m, d), local_midnight(y, m, d + 1)))
        }
        _ => None,
    }
}

fn date_cmp(v: &str) -> Option<Cmp> {
    let (y, m, d, wd) = today();
    let day0 = local_midnight(y, m, d);
    let week0 = local_midnight(y, m, d - (wd + 6) % 7); // weeks start on Monday
    let month0 = local_midnight(y, m, 1);
    let year0 = local_midnight(y, 1, 1);
    let far = f64::MAX;
    Some(match v.replace(['_', ' '], "").as_str() {
        "today" => Cmp::Range(day0, far),
        "yesterday" => Cmp::Range(local_midnight(y, m, d - 1), day0),
        "thisweek" | "week" => Cmp::Range(week0, far),
        "lastweek" => Cmp::Range(week0 - 7.0 * 86_400.0, week0),
        "thismonth" | "month" => Cmp::Range(month0, far),
        "lastmonth" => Cmp::Range(local_midnight(y, m - 1, 1), month0),
        "thisyear" | "year" => Cmp::Range(year0, far),
        "lastyear" => Cmp::Range(local_midnight(y - 1, 1, 1), year0),
        "older" | "earlier" => Cmp::Lt(year0),
        s => {
            if let Some(x) = s.strip_prefix(">=").or_else(|| s.strip_prefix('>')) {
                Cmp::Gt(period(x)?.0)
            } else if let Some(x) = s.strip_prefix("<=").or_else(|| s.strip_prefix('<')) {
                Cmp::Lt(period(x)?.0)
            } else if let Some((a, b)) = s.split_once("..") {
                Cmp::Range(period(a)?.0, period(b)?.1)
            } else {
                let (a, b) = period(s)?;
                Cmp::Range(a, b)
            }
        }
    })
}

fn glob_or_name(word: &str) -> Test {
    if word.contains('*') || word.contains('?') {
        Test::Glob(word.chars().collect())
    } else {
        Test::Name(word.to_string())
    }
}

fn keyword(key: &str, val: &str) -> Option<Test> {
    let v = val.to_lowercase();
    Some(match key {
        "kind" | "type" | "is" => kind_list(&v).unwrap_or(Test::Never),
        "ext" | "extension" => Test::Ext(v.split([';', ',', '|']).map(|e| e.trim().trim_start_matches('.').to_string()).filter(|e| !e.is_empty()).collect()),
        "size" => size_cmp(&v).map(Test::Size).unwrap_or(Test::Never),
        "date" | "modified" | "datemodified" | "dm" => date_cmp(&v).map(|cmp| Test::Date { created: false, cmp }).unwrap_or(Test::Never),
        "created" | "datecreated" | "dc" => date_cmp(&v).map(|cmp| Test::Date { created: true, cmp }).unwrap_or(Test::Never),
        "tag" | "tags" | "label" => Test::Tag(v),
        "in" | "folder" | "path" => Test::In(v),
        "name" | "file" => glob_or_name(&v),
        "regex" | "re" => Regex::new(&format!("(?i){val}")).map(Test::Regex).unwrap_or(Test::Never),
        "content" | "contents" | "text" => Test::Content(val.to_string()),
        _ => return None,
    })
}

/// Splits the query into words, keeping "quoted phrases", key:"quoted values" and /regex/ together.
fn tokens(q: &str) -> Vec<String> {
    let chars: Vec<char> = q.chars().collect();
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut quoted = false;
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if !quoted && c == '/' && (cur.is_empty() || cur == "-" || cur == "!") {
            // a regex runs to the next "/" that ends a word
            cur.push('/');
            i += 1;
            while i < chars.len() {
                let d = chars[i];
                cur.push(d);
                i += 1;
                if d == '/' && (i == chars.len() || chars[i].is_whitespace()) {
                    break;
                }
            }
            continue;
        }
        match c {
            '"' => {
                quoted = !quoted;
                cur.push(c);
            }
            c if c.is_whitespace() && !quoted => {
                if !cur.is_empty() {
                    out.push(std::mem::take(&mut cur));
                }
            }
            '|' if !quoted => {
                if !cur.is_empty() {
                    out.push(std::mem::take(&mut cur));
                }
                out.push("|".into());
            }
            _ => cur.push(c),
        }
        i += 1;
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

fn unquote(s: &str) -> String {
    s.trim_matches('"').to_string()
}

pub fn parse(q: &str) -> Query {
    let mut groups: Vec<Vec<Term>> = vec![Vec::new()];
    let mut neg_next = false;
    for tok in tokens(q) {
        if tok == "|" || tok == "OR" {
            if !groups.last().unwrap().is_empty() {
                groups.push(Vec::new());
            }
            continue;
        }
        if tok == "NOT" {
            neg_next = true;
            continue;
        }
        if tok == "AND" {
            continue;
        }
        let (mut neg, mut t) = (std::mem::take(&mut neg_next), tok.as_str());
        if let Some(rest) = t.strip_prefix('-').or_else(|| t.strip_prefix('!')) {
            if !rest.is_empty() {
                neg = !neg;
                t = rest;
            }
        }
        let test = if t.len() > 2 && t.starts_with('/') && t.ends_with('/') {
            Regex::new(&format!("(?i){}", &t[1..t.len() - 1])).map(Test::Regex).unwrap_or(Test::Never)
        } else if t.starts_with('"') {
            Test::Name(unquote(t).to_lowercase())
        } else if let Some((k, v)) = t.split_once(':').filter(|(k, v)| !k.is_empty() && !v.is_empty() && !k.contains('"')) {
            match keyword(&k.to_lowercase(), &unquote(v)) {
                Some(test) => test,
                None => glob_or_name(&t.to_lowercase()),
            }
        } else {
            glob_or_name(&t.to_lowercase())
        };
        groups.last_mut().unwrap().push(Term { neg, test });
    }
    groups.retain(|g| !g.is_empty());
    // cheap tests first, so slow ones (tags) only run for names that already match
    for g in &mut groups {
        g.sort_by_key(|t| match t.test {
            Test::Tag(_) => 2,
            Test::Size(_) | Test::Date { .. } => 1,
            _ => 0,
        });
    }
    Query { groups }
}

/// An item being tested; its details are read only if a term needs them.
pub struct Item<'a> {
    pub name: &'a str,
    pub path: &'a Path,
    pub is_dir: bool,
    meta: OnceCell<Option<fs::Metadata>>,
    tags: OnceCell<Vec<String>>,
    lower: OnceCell<String>,
}

impl<'a> Item<'a> {
    pub fn new(name: &'a str, path: &'a Path, is_dir: bool) -> Self {
        Item { name, path, is_dir, meta: OnceCell::new(), tags: OnceCell::new(), lower: OnceCell::new() }
    }
    fn lower(&self) -> &str {
        self.lower.get_or_init(|| self.name.to_lowercase())
    }
    fn meta(&self) -> Option<&fs::Metadata> {
        self.meta.get_or_init(|| fs::metadata(self.path).ok()).as_ref()
    }
    fn ext(&self) -> String {
        self.path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default()
    }
    fn bundle(&self) -> bool {
        self.is_dir && matches!(self.ext().as_str(), "app" | "pkg" | "bundle" | "framework" | "photoslibrary")
    }
}

fn glob(p: &[char], n: &[char]) -> bool {
    let (mut pi, mut ni, mut star, mut mark) = (0, 0, None::<usize>, 0);
    while ni < n.len() {
        if pi < p.len() && (p[pi] == '?' || p[pi] == n[ni]) {
            pi += 1;
            ni += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star = Some(pi);
            mark = ni;
            pi += 1;
        } else if let Some(s) = star {
            pi = s + 1;
            mark += 1;
            ni = mark;
        } else {
            return false;
        }
    }
    while pi < p.len() && p[pi] == '*' {
        pi += 1;
    }
    pi == p.len()
}

fn secs(t: std::io::Result<SystemTime>) -> f64 {
    t.ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs_f64()).unwrap_or(0.0)
}

fn test(t: &Test, it: &Item) -> bool {
    match t {
        Test::Name(s) => it.lower().contains(s.as_str()),
        Test::Glob(p) => glob(p, &it.lower().chars().collect::<Vec<_>>()),
        Test::Regex(r) => r.is_match(it.name),
        Test::Ext(list) => (!it.is_dir || it.bundle()) && list.iter().any(|e| *e == it.ext()),
        Test::Kind(list) => (!it.is_dir || it.bundle()) && list.contains(&it.ext().as_str()),
        Test::Folder => it.is_dir && !it.bundle(),
        Test::File => !it.is_dir || it.bundle(),
        Test::Size(c) => !it.is_dir && it.meta().is_some_and(|m| c.test(m.len() as f64)),
        Test::Date { created, cmp } => it.meta().is_some_and(|m| cmp.test(secs(if *created { m.created() } else { m.modified() }))),
        Test::Tag(name) => it
            .tags
            .get_or_init(|| crate::tags::read_tags(it.path).into_iter().map(|t| t.name.to_lowercase()).collect())
            .iter()
            .any(|t| t == name || t.contains(name.as_str())),
        Test::In(s) => it.path.parent().is_some_and(|p| p.to_string_lossy().to_lowercase().contains(s.as_str())),
        // Spotlight already chose these files; nothing more to check here
        Test::Content(_) => true,
        Test::Never => false,
    }
}

impl Query {
    pub fn is_empty(&self) -> bool {
        self.groups.is_empty()
    }

    pub fn matches(&self, it: &Item) -> bool {
        self.groups.iter().any(|g| g.iter().all(|t| test(&t.test, it) != t.neg))
    }

    /// The text to look for inside files, if the search asks for it (content:"...").
    pub fn content(&self) -> Option<String> {
        self.groups.iter().flatten().find_map(|t| match &t.test {
            Test::Content(s) if !t.neg => Some(s.clone()),
            _ => None,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn check(q: &str, name: &str, is_dir: bool) -> bool {
        let p = std::path::PathBuf::from(format!("/Users/me/Downloads/{name}"));
        parse(q).matches(&Item::new(name, &p, is_dir))
    }

    #[test]
    fn words_phrases_and_operators() {
        assert!(check("report", "Annual Report.pdf", false));
        assert!(check("annual report", "Report annual.pdf", false), "words in any order");
        assert!(!check("\"annual report\"", "Report annual.pdf", false), "a phrase keeps its order");
        assert!(check("\"annual report\"", "The Annual Report.pdf", false));
        assert!(check("*.dta", "a.dta", false) && !check("*.dta", "a.dtax", false));
        assert!(check("cat | dog", "dog.jpg", false) && check("cat OR dog", "cat.jpg", false) && !check("cat | dog", "cow.jpg", false));
        assert!(check("report -draft", "report final.pdf", false) && !check("report -draft", "report draft.pdf", false));
        assert!(!check("report NOT draft", "report draft.pdf", false) && !check("report !draft", "Draft report.pdf", false));
        assert!(check("/^img_\\d+\\.jpe?g$/", "IMG_2041.jpg", false) && !check("/^img_\\d+$/", "IMG_x.jpg", false));
        assert!(check("regex:^IMG", "img_1.png", false));
    }

    #[test]
    fn keywords() {
        assert!(check("kind:pdf", "a.PDF", false) && !check("kind:pdf", "a.docx", false));
        assert!(check("kind:picture", "a.heic", false) && check("kind:folder", "Stuff", true) && !check("kind:folder", "x.app", true));
        assert!(check("kind:app", "Safari.app", true) && check("type:file", "x.txt", false));
        assert!(check("ext:jpg;png", "a.png", false) && check("ext:.jpg", "a.jpg", false) && !check("ext:jpg", "jpg", false));
        assert!(check("in:downloads report", "report.pdf", false) && !check("in:desktop report", "report.pdf", false));
        assert!(check("name:inv*", "invoice.pdf", false));
        assert!(!check("kind:nonsense", "a.pdf", false), "an unknown kind matches nothing");
        assert!(check("kind:pdf | kind:folder", "Old", true));
        let q = parse("content:\"hello world\" kind:pdf");
        assert_eq!(q.content().as_deref(), Some("hello world"));
    }

    #[test]
    fn sizes_and_dates() {
        let d = std::env::temp_dir().join(format!("pane-q-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        let f = d.join("big.bin");
        fs::write(&f, vec![0u8; 2 * 1024 * 1024]).unwrap();
        let it = |q: &str| parse(q).matches(&Item::new("big.bin", &f, false));
        assert!(it("size:>1mb") && !it("size:<1mb") && it("size:1mb..3mb") && it("size:medium") && !it("size:empty") && it("size:2mb"));
        assert!(it("date:today") && it("modified:thisweek") && it("date:thisyear") && !it("date:yesterday") && !it("date:lastyear"));
        assert!(it("date:>2020-01-01") && !it("date:<2020") && it("created:today"));
        let year = today().0;
        assert!(it(&format!("date:{year}")) && !it(&format!("date:{}", year - 1)));
        assert!(!it("date:garbage"));
        let _ = fs::remove_dir_all(&d);
    }
}
