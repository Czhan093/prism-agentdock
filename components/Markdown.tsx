"use client";
import { memo } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

// 不渲染原始 HTML；外部图片不自动加载，避免打开历史时意外发起请求
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="prose-aw">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        components={{
          img: ({ alt, src }) => (
            <a href={typeof src === "string" ? src : "#"} target="_blank" rel="noreferrer noopener" className="text-sm">
              [Image: {alt || "Untitled"}]
            </a>
          ),
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noreferrer noopener">
              {children}
            </a>
          ),
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
});
