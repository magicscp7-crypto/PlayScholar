import type { AiSettings, SavedAiProfile } from "../ipc/documents";
import type { DynamicQuizSettings } from "../ipc/dynamic";

export type ProviderCategory = "cloud" | "local" | "bridge" | "custom";

export interface ProviderPresetMeta {
  id: string;
  category: ProviderCategory;
  nameZh: string;
  nameEn: string;
  badgeZh: string;
  badgeEn: string;
  descZh: string;
  descEn: string;
  requiresApiKey: boolean;
  isManualBridge?: boolean;
  textBaseUrl: string;
  textModel: string;
  visionSameAsText: boolean;
  visionBaseUrl: string;
  visionModel: string;
  keyHintZh: string;
  keyHintEn: string;
}

export const AI_PROVIDER_PRESETS: readonly ProviderPresetMeta[] = [
  {
    id: "deepseek",
    category: "cloud",
    nameZh: "DeepSeek + 通义视觉",
    nameEn: "DeepSeek + Qwen Vision",
    badgeZh: "性价比高",
    badgeEn: "Best Value",
    descZh: "文本用 DeepSeek-V3，公式/扫描页可选搭通义视觉",
    descEn: "DeepSeek for text & cards, optional Qwen-VL for scanned slides",
    requiresApiKey: true,
    textBaseUrl: "https://api.deepseek.com/v1",
    textModel: "deepseek-chat",
    visionSameAsText: false,
    visionBaseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    visionModel: "qwen-vl-plus",
    keyHintZh: "前往 platform.deepseek.com 创建 API Key",
    keyHintEn: "Create an API key at platform.deepseek.com",
  },
  {
    id: "qwen",
    category: "cloud",
    nameZh: "通义千问 DashScope",
    nameEn: "Alibaba Qwen DashScope",
    badgeZh: "国内直连",
    badgeEn: "CN Direct",
    descZh: "国内网络稳定，同平台提供文本 + 视觉多模态模型",
    descEn: "Fast direct access with both text and vision models",
    requiresApiKey: true,
    textBaseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    textModel: "qwen-plus",
    visionSameAsText: false,
    visionBaseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    visionModel: "qwen-vl-plus",
    keyHintZh: "在阿里云百炼控制台获取 DashScope API Key",
    keyHintEn: "Get your key from Alibaba Cloud Model Studio",
  },
  {
    id: "gemini",
    category: "cloud",
    nameZh: "Google Gemini",
    nameEn: "Google Gemini",
    badgeZh: "多模态合一",
    badgeEn: "All-in-One",
    descZh: "单个模型同时处理文本与图片公式，只需填 1 个 Key",
    descEn: "Single multimodal model handles text and images with 1 key",
    requiresApiKey: true,
    textBaseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    textModel: "gemini-2.5-flash",
    visionSameAsText: true,
    visionBaseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    visionModel: "gemini-2.5-flash",
    keyHintZh: "在 Google AI Studio (aistudio.google.com) 免费获取 Key",
    keyHintEn: "Get a key at Google AI Studio (aistudio.google.com)",
  },
  {
    id: "siliconflow",
    category: "cloud",
    nameZh: "硅基流动 SiliconFlow",
    nameEn: "SiliconFlow",
    badgeZh: "聚合平台",
    badgeEn: "Aggregator",
    descZh: "一站式调用 DeepSeek 与 Qwen2.5-VL，国内低延迟",
    descEn: "Unified endpoint for DeepSeek & Qwen-VL models",
    requiresApiKey: true,
    textBaseUrl: "https://api.siliconflow.cn/v1",
    textModel: "deepseek-ai/DeepSeek-V3",
    visionSameAsText: false,
    visionBaseUrl: "https://api.siliconflow.cn/v1",
    visionModel: "Qwen/Qwen2.5-VL-72B-Instruct",
    keyHintZh: "前往 cloud.siliconflow.cn 获取 API Key",
    keyHintEn: "Get your API key at cloud.siliconflow.cn",
  },
  {
    id: "openrouter",
    category: "cloud",
    nameZh: "OpenRouter",
    nameEn: "OpenRouter",
    badgeZh: "全球模型",
    badgeEn: "Multi-Model",
    descZh: "一个 Key 自由切换 Claude / GPT / Gemini 全部模型",
    descEn: "One key to access Gemini, Claude, GPT & more",
    requiresApiKey: true,
    textBaseUrl: "https://openrouter.ai/api/v1",
    textModel: "google/gemini-2.5-flash",
    visionSameAsText: true,
    visionBaseUrl: "https://openrouter.ai/api/v1",
    visionModel: "google/gemini-2.5-flash",
    keyHintZh: "前往 openrouter.ai/keys 生成 API Key",
    keyHintEn: "Create a key at openrouter.ai/keys",
  },
  {
    id: "ollama",
    category: "local",
    nameZh: "本地 Ollama",
    nameEn: "Local Ollama",
    badgeZh: "本地免费",
    badgeEn: "Local Free",
    descZh: "完全离线运行在本机，无需 API Key 与网络费用",
    descEn: "Runs locally on your machine — no API key required",
    requiresApiKey: false,
    textBaseUrl: "http://127.0.0.1:11434/v1",
    textModel: "qwen2.5:7b",
    visionSameAsText: false,
    visionBaseUrl: "http://127.0.0.1:11434/v1",
    visionModel: "qwen2.5vl:7b",
    keyHintZh: "本地 Ollama 默认无需填写 API Key（确保已启动 ollama serve）",
    keyHintEn: "No API key needed locally (make sure Ollama is running)",
  },
  {
    id: "manual_bridge",
    category: "bridge",
    nameZh: "手动桥接模式",
    nameEn: "Manual Bridge",
    badgeZh: "零 API Key",
    badgeEn: "Zero API Key",
    descZh: "复制提示词给 ChatGPT / Claude / Antigravity / DeepSeek 网页端，贴回 JSON 即可",
    descEn: "Copy prompts to any desktop/web AI and paste JSON back — zero API cost",
    requiresApiKey: false,
    isManualBridge: true,
    textBaseUrl: "manual://bridge",
    textModel: "manual-bridge",
    visionSameAsText: true,
    visionBaseUrl: "manual://bridge",
    visionModel: "manual-bridge",
    keyHintZh: "无需填写任何接口或密钥，保存后即可直接使用",
    keyHintEn: "No endpoint or API key needed — ready immediately",
  },
  {
    id: "custom",
    category: "custom",
    nameZh: "自定义 OpenAI 兼容接口",
    nameEn: "Custom OpenAI-Compatible",
    badgeZh: "自由填写",
    badgeEn: "Custom",
    descZh: "适用于中转站、自建 OneAPI / NewAPI / vLLM / LM Studio",
    descEn: "For custom proxies, OneAPI, vLLM, or LM Studio",
    requiresApiKey: true,
    textBaseUrl: "",
    textModel: "",
    visionSameAsText: true,
    visionBaseUrl: "",
    visionModel: "",
    keyHintZh: "填写你的中转站 Base URL（通常以 /v1 结尾）、Key 与模型 ID",
    keyHintEn: "Enter your OpenAI-compatible Base URL (/v1), key, and model ID",
  },
];

export function isManualBridgeSettings(settings: Pick<AiSettings, "providerPreset" | "textBaseUrl">): boolean {
  return (
    settings.providerPreset === "manual_bridge" ||
    settings.textBaseUrl.trim().toLowerCase().startsWith("manual://")
  );
}

export function isLocalEndpoint(url: string): boolean {
  const lower = url.trim().toLowerCase();
  return lower.includes("127.0.0.1") || lower.includes("localhost") || lower.includes("0.0.0.0");
}

export function detectPresetId(settings: AiSettings): string {
  if (isManualBridgeSettings(settings)) return "manual_bridge";
  if (
    settings.providerPreset &&
    AI_PROVIDER_PRESETS.some((p) => p.id === settings.providerPreset)
  ) {
    return settings.providerPreset;
  }
  const url = settings.textBaseUrl.trim().toLowerCase();
  const matched = AI_PROVIDER_PRESETS.find(
    (p) => p.textBaseUrl && url.startsWith(p.textBaseUrl.toLowerCase()),
  );
  return matched?.id ?? "custom";
}

export interface PipelineRouteSummary {
  textReady: boolean;
  textLabel: string;
  textSub: string;
  visionReady: boolean;
  visionLabel: string;
  visionSub: string;
  dynamicReady: boolean;
  dynamicLabel: string;
  dynamicSub: string;
}

export function computePipelineRouteSummary(
  settings: AiSettings,
  dynSettings: DynamicQuizSettings,
  isEn: boolean,
): PipelineRouteSummary {
  const manual = isManualBridgeSettings(settings);
  const local = isLocalEndpoint(settings.textBaseUrl);
  const textHasKey = Boolean(settings.textApiKey.trim()) || local || manual;
  const textReady = manual || (Boolean(settings.textBaseUrl.trim()) && Boolean(settings.textModel.trim()) && textHasKey);

  const textLabel = manual
    ? isEn
      ? "Manual Bridge"
      : "手动桥接（零 Key）"
    : settings.textModel.trim() || (isEn ? "Not configured" : "未配置模型");

  const textSub = manual
    ? isEn
      ? "Prompt copy & paste"
      : "复制提示词即用"
    : !settings.textBaseUrl.trim()
      ? isEn
        ? "Missing Base URL"
        : "缺少 Base URL"
      : !textHasKey
        ? isEn
          ? "Missing API Key"
          : "待填写 API Key"
        : local
          ? isEn
            ? "Local endpoint"
            : "本地接口就绪"
          : isEn
            ? "API Key configured"
            : "密钥已配置";

  let visionReady = textReady;
  let visionLabel = textLabel;
  let visionSub = isEn ? "Reuses Text Model" : "复用主文本模型";

  if (manual) {
    visionReady = true;
    visionLabel = isEn ? "Manual Bridge" : "手动桥接";
    visionSub = isEn ? "Paste slide screenshots" : "截图贴给网页 AI";
  } else if (!settings.visionSameAsText) {
    const vLocal = isLocalEndpoint(settings.visionBaseUrl);
    const vHasKey = Boolean(settings.visionApiKey.trim()) || vLocal;
    visionReady = Boolean(settings.visionBaseUrl.trim()) && Boolean(settings.visionModel.trim()) && vHasKey;
    visionLabel = settings.visionModel.trim() || (isEn ? "Not configured" : "未配置视觉模型");
    visionSub = !settings.visionBaseUrl.trim()
      ? isEn
        ? "Optional · Not set"
        : "可选 · 未填地址"
      : !vHasKey
        ? isEn
          ? "Missing Vision Key"
          : "待填视觉 API Key"
        : isEn
          ? "Independent Vision API"
          : "独立视觉模型就绪";
  }

  let dynamicReady = textReady;
  let dynamicLabel = textLabel;
  let dynamicSub = isEn ? "Follows Text Model" : "跟随主文本模型";

  if (dynSettings.modelSource === "profile") {
    const prof: SavedAiProfile | undefined = (settings.savedProfiles ?? []).find(
      (p) => p.id === dynSettings.selectedProfileId,
    );
    if (prof) {
      dynamicReady = Boolean(prof.textModel.trim()) && (Boolean(prof.textApiKey.trim()) || isLocalEndpoint(prof.textBaseUrl));
      dynamicLabel = prof.name;
      dynamicSub = prof.textModel;
    } else {
      dynamicReady = false;
      dynamicLabel = isEn ? "Profile not selected" : "未选择方案";
      dynamicSub = isEn ? "Pick a saved profile below" : "请在下方动态出题区选择";
    }
  } else if (dynSettings.modelSource === "custom") {
    const dLocal = isLocalEndpoint(dynSettings.customBaseUrl);
    const dHasKey = Boolean(dynSettings.customApiKey.trim()) || dLocal;
    dynamicReady = Boolean(dynSettings.customBaseUrl.trim()) && Boolean(dynSettings.customModel.trim()) && dHasKey;
    dynamicLabel = dynSettings.customModel.trim() || (isEn ? "Custom model" : "自定义出题模型");
    dynamicSub = dynamicReady
      ? isEn
        ? "Custom endpoint"
        : "独立出题接口就绪"
      : isEn
        ? "Incomplete custom config"
        : "自定义参数待补全";
  }

  return {
    textReady,
    textLabel,
    textSub,
    visionReady,
    visionLabel,
    visionSub,
    dynamicReady,
    dynamicLabel,
    dynamicSub,
  };
}
