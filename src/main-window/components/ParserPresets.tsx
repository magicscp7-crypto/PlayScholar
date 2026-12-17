import { useState } from "react";
import { useTranslation } from "react-i18next";
import { endpoints } from "../pipeline/external";
import type { AiSettings } from "../../shared/ipc/documents";

export function ParserPresets({
  value,
  change,
}: {
  value: AiSettings;
  change: (v: AiSettings) => void;
}) {
  const en = useTranslation().i18n.language.startsWith("en");
  const [test, set] = useState("");
  return (
    <div className="flex flex-wrap gap-3 items-center my-2 text-xs">
      <select
        aria-label={en ? "Parser" : "解析器"}
        className="rounded p-2 bg-[var(--ps-card)]"
        value={value.externalParserKind || "custom"}
        onChange={(e) => {
          const k = e.target.value as keyof typeof endpoints;
          set("");
          change({
            ...value,
            externalParserKind: k,
            externalParserUrl: endpoints[k],
            externalParserApiKey: "",
          });
        }}
      >
        {Object.keys(endpoints).map((k) => (
          <option key={k}>{k}</option>
        ))}
      </select>
      <button
        disabled={!value.externalParserUrl}
        onClick={async () => {
          set("…");
          try {
            const r = await fetch(value.externalParserUrl, {
              method: "OPTIONS",
              signal: AbortSignal.timeout(8000),
            });
            set((en ? "HTTP response " : "接口响应 ") + r.status);
          } catch {
            set(en ? "Unreachable" : "无法连接");
          }
        }}
      >
        {en ? "Test endpoint" : "测试连通性"}
      </button>
      {test}
    </div>
  );
}
