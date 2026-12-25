import { useEffect, useState } from "react";
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import go from "highlight.js/lib/languages/go";
import ini from "highlight.js/lib/languages/ini";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import julia from "highlight.js/lib/languages/julia";
import kotlin from "highlight.js/lib/languages/kotlin";
import latex from "highlight.js/lib/languages/latex";
import lua from "highlight.js/lib/languages/lua";
import makefile from "highlight.js/lib/languages/makefile";
import markdown from "highlight.js/lib/languages/markdown";
import matlab from "highlight.js/lib/languages/matlab";
import perl from "highlight.js/lib/languages/perl";
import php from "highlight.js/lib/languages/php";
import plaintext from "highlight.js/lib/languages/plaintext";
import python from "highlight.js/lib/languages/python";
import r from "highlight.js/lib/languages/r";
import ruby from "highlight.js/lib/languages/ruby";
import rust from "highlight.js/lib/languages/rust";
import scss from "highlight.js/lib/languages/scss";
import sql from "highlight.js/lib/languages/sql";
import stata from "highlight.js/lib/languages/stata";
import swift from "highlight.js/lib/languages/swift";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import { api } from "../api";
import type { Entry } from "../api";

const LANGS = { bash, c, cpp, csharp, css, diff, dockerfile, go, ini, java, javascript, json, julia, kotlin, latex, lua, makefile, markdown, matlab, perl, php, plaintext, python, r, ruby, rust, scss, sql, stata, swift, typescript, xml, yaml };
Object.entries(LANGS).forEach(([name, lang]) => hljs.registerLanguage(name, lang));

/** File extension -> highlight.js language. Anything listed here gets a text preview. */
const BY_EXT: Record<string, string> = {
  txt: "plaintext", log: "plaintext", csv: "plaintext", tsv: "plaintext", text: "plaintext", rtf: "plaintext",
  md: "markdown", markdown: "markdown", json: "json", geojson: "json", ipynb: "json",
  js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "javascript", ts: "typescript", tsx: "typescript",
  py: "python", rs: "rust", go: "go", java: "java", kt: "kotlin", swift: "swift", rb: "ruby", php: "php", pl: "perl", lua: "lua",
  c: "c", h: "c", cpp: "cpp", cc: "cpp", hpp: "cpp", cs: "csharp", jl: "julia", m: "matlab",
  r: "r", rmd: "markdown", do: "stata", ado: "stata", sql: "sql", tex: "latex", bib: "latex",
  html: "xml", htm: "xml", xml: "xml", svg: "xml", plist: "xml", css: "css", scss: "scss",
  sh: "bash", zsh: "bash", bash: "bash", command: "bash", yaml: "yaml", yml: "yaml", toml: "ini", ini: "ini", cfg: "ini", conf: "ini", env: "ini",
  diff: "diff", patch: "diff",
};
const BY_NAME: Record<string, string> = { dockerfile: "dockerfile", makefile: "makefile", ".gitignore": "plaintext", ".zshrc": "bash", ".bashrc": "bash", license: "plaintext", readme: "markdown" };

export const previewLanguage = (e: Entry): string | null =>
  e.is_dir ? null : BY_EXT[e.extension] ?? BY_NAME[e.name.toLowerCase()] ?? null;

const MAX = 128 * 1024;

/** The first part of a text or code file, with syntax colours (Details pane). */
export function CodePreview({ entry }: { entry: Entry }) {
  const [html, setHtml] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setHtml(null);
    setNote(null);
    const lang = previewLanguage(entry) ?? "plaintext";
    api.readText(entry.path, MAX)
      .then((t) => {
        if (!alive) return;
        if (t.binary) { setNote("No text preview for this file."); return; }
        // Very long single files are slow to colour; plain text is fine for those.
        const out = t.text.length > 60_000 ? hljs.highlight(t.text, { language: "plaintext" }) : hljs.highlight(t.text, { language: lang, ignoreIllegals: true });
        setHtml(out.value);
        if (t.truncated) setNote(`Showing the first ${Math.round(MAX / 1024)} KB.`);
      })
      .catch(() => { if (alive) setNote("Couldn't read this file."); });
    return () => { alive = false; };
  }, [entry.path, entry.modified]);

  return (
    <div className="code-preview">
      {html != null && <pre className="hljs"><code dangerouslySetInnerHTML={{ __html: html }} /></pre>}
      {note && <div className="code-note">{note}</div>}
    </div>
  );
}
