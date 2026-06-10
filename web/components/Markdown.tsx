"use client";

// Markdown — renders agent narration (which uses **bold**, lists, headings, etc.) safely.
// react-markdown does not render raw HTML by default, so this is XSS-safe. Styling is kept tight
// so it sits cleanly inside the narration panel without large default margins.

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { CSSProperties } from "react";

const components = {
  p: (props: any) => <p style={{ margin: "0 0 8px", lineHeight: 1.6 }} {...props} />,
  ul: (props: any) => <ul style={{ margin: "0 0 8px", paddingLeft: 20 }} {...props} />,
  ol: (props: any) => <ol style={{ margin: "0 0 8px", paddingLeft: 20 }} {...props} />,
  li: (props: any) => <li style={{ margin: "2px 0", lineHeight: 1.5 }} {...props} />,
  h1: (props: any) => <h3 style={{ margin: "8px 0 6px", fontSize: 16 }} {...props} />,
  h2: (props: any) => <h4 style={{ margin: "8px 0 6px", fontSize: 15 }} {...props} />,
  h3: (props: any) => <h5 style={{ margin: "8px 0 4px", fontSize: 14 }} {...props} />,
  strong: (props: any) => <strong style={{ fontWeight: 700, color: "#0f172a" }} {...props} />,
  em: (props: any) => <em style={{ fontStyle: "italic" }} {...props} />,
  code: (props: any) => (
    <code
      style={{
        background: "#e2e8f0",
        borderRadius: 4,
        padding: "1px 5px",
        fontSize: "0.9em",
        fontFamily: "ui-monospace, monospace",
      }}
      {...props}
    />
  ),
  blockquote: (props: any) => (
    <blockquote
      style={{ margin: "0 0 8px", paddingLeft: 12, borderLeft: "3px solid #cbd5e1", color: "#475569" }}
      {...props}
    />
  ),
  a: (props: any) => <a style={{ color: "#2563eb" }} target="_blank" rel="noreferrer" {...props} />,
  hr: () => <hr style={{ border: "none", borderTop: "1px solid #e2e8f0", margin: "10px 0" }} />,
  table: (props: any) => (
    <table style={{ borderCollapse: "collapse", fontSize: 12, margin: "0 0 8px" }} {...props} />
  ),
  th: (props: any) => <th style={{ border: "1px solid #e2e8f0", padding: "3px 6px", textAlign: "left" }} {...props} />,
  td: (props: any) => <td style={{ border: "1px solid #e2e8f0", padding: "3px 6px" }} {...props} />,
};

export default function Markdown({ children, style }: { children: string; style?: CSSProperties }) {
  return (
    <div style={style}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {children}
      </ReactMarkdown>
    </div>
  );
}
