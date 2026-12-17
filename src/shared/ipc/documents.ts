import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "./overlay";

export type ReasoningEffort = "default" | "none" | "low" | "medium" | "high";

export interface SavedAiProfile {
  id: string;
  name: string;
  textBaseUrl: string;
  textApiKey: string;
  textModel: string;
  textReasoningEffort: ReasoningEffort;
  visionSameAsText: boolean;
  visionBaseUrl: string;
  visionApiKey: string;
  visionModel: string;
}

export interface AiSettings {
  providerPreset: string;
  textBaseUrl: string;
  textApiKey: string;
  textModel: string;
  textReasoningEffort: ReasoningEffort;
  visionSameAsText: boolean;
  visionBaseUrl: string;
  visionApiKey: string;
  visionModel: string;
  chunkSize: number;
  externalParserKind?: string;
  externalParserUrl: string;
  externalParserApiKey: string;
  activeProfileId: string;
  savedProfiles: SavedAiProfile[];
}

export interface DocumentRecord {
  id: string;
  deckId: string;
  courseId: string;
  filename: string;
  fileType: string;
  totalPages: number;
  parseStatus: string;
  createdAt: string;
}

export interface DocumentPageRecord {
  id: string;
  documentId: string;
  pageNumber: number;
  rawText: string;
  imagePath: string | null;
  pageRole: "content" | "cover" | "toc" | "blank" | string;
  needsVision: boolean;
  audited: boolean;
  kpCount: number;
}

export interface KnowledgePointRecord {
  id: string;
  deckId: string;
  documentId: string;
  pageNumber: number;
  category: string;
  title: string;
  summary: string;
  sourcePages?: [number,string][];
  sourceExcerpt: string;
  status: "active" | "ignored" | string;
  groundingStatus: "verified" | "weak" | "vision" | "unverified" | string;
  groundingScore: number;
  importance: number;
  cardCount: number;
  priorityTier: "S" | "A" | "B" | "C" | "D" | string;
  priorityReason: string;
  examEvidence: string;
}

export type StudyDepthMode = "full" | "exam" | "cram";

export interface DeckExamContext {
  deckId: string;
  teacherNotes: string;
  pastExams: string;
  studyDepth: StudyDepthMode | string;
}

export interface KpPriorityUpdateInput {
  id: string;
  priorityTier: "S" | "A" | "B" | "C" | "D";
  priorityReason: string;
  examEvidence: string;
}

export interface PageUploadInput {
  pageNumber: number;
  rawText: string;
  imageBase64: string | null;
  needsVision: boolean;
}

export interface SaveKnowledgePointInput {
  pageNumber: number;
  category: string;
  title: string;
  summary: string;
  sourceExcerpt: string;
  groundingStatus?: string;
  groundingScore?: number;
}

export interface PageAuditUpdateInput {
  pageNumber: number;
  pageRole: string;
  audited: boolean;
}

export const DEFAULT_AI_SETTINGS: AiSettings = {
  providerPreset: "custom",
  textBaseUrl: "https://api.deepseek.com/v1",
  textApiKey: "",
  textModel: "deepseek-chat",
  textReasoningEffort: "default",
  visionSameAsText: false,
  visionBaseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
  visionApiKey: "",
  visionModel: "qwen-vl-plus",
  chunkSize: 15,
  externalParserUrl: "",
  externalParserApiKey: "",
  activeProfileId: "",
  savedProfiles: [],
};

export async function getAiSettings(): Promise<AiSettings> {
  if (!isTauriRuntime()) return DEFAULT_AI_SETTINGS;
  return invoke<AiSettings>("get_ai_settings");
}

export async function saveAiSettings(settings: AiSettings): Promise<AiSettings> {
  if (!isTauriRuntime()) return settings;
  return invoke<AiSettings>("save_ai_settings", { settings });
}

export async function createDocumentWithPages(params: {
  deckId: string;
  filename: string;
  fileType: string;
  pages: PageUploadInput[];
  replaceId?:string;
}): Promise<DocumentRecord> {
  return invoke<DocumentRecord>("create_document_with_pages", params);
}

export async function listDocuments(
  deckId?: string,
  courseId?: string,
): Promise<DocumentRecord[]> {
  if (!isTauriRuntime()) return [];
  return invoke<DocumentRecord[]>("list_documents", {
    courseId: courseId ?? null,
    deckId: deckId ?? null,
  });
}

export async function deleteDocument(
  documentId: string,
  deleteCards = false,
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("delete_document", { documentId, deleteCards });
}

export async function reassignDocumentDeck(
  documentId: string,
  deckId: string,
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("reassign_document_deck", { documentId, deckId });
}

export async function listDocumentPages(documentId: string): Promise<DocumentPageRecord[]> {
  if (!isTauriRuntime()) return [];
  return invoke<DocumentPageRecord[]>("list_document_pages", { documentId });
}

export async function listKnowledgePoints(
  documentId: string,
  targetDeckId?: string,
): Promise<KnowledgePointRecord[]> {
  if (!isTauriRuntime()) return [];
  return invoke<KnowledgePointRecord[]>("list_knowledge_points", {
    documentId,
    targetDeckId: targetDeckId ?? null,
  });
}

export async function saveChunkAuditResult(params: {
  deckId: string;
  documentId: string;
  pageUpdates: PageAuditUpdateInput[];
  knowledgePoints: SaveKnowledgePointInput[];
  replacePages: number[];
}): Promise<void> {
  await invoke("save_chunk_audit_result", params);
}

export async function toggleKnowledgePointStatus(
  kpId: string,
  status: "active" | "ignored",
): Promise<void> {
  await invoke("toggle_knowledge_point_status", { kpId, status });
}

export async function setKpImportance(kpId: string, importance: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_kp_importance", { kpId, importance });
}

export async function getDeckExamContext(deckId: string): Promise<DeckExamContext> {
  if (!isTauriRuntime()) {
    return { deckId, teacherNotes: "", pastExams: "", studyDepth: "full" };
  }
  return invoke<DeckExamContext>("get_deck_exam_context", { deckId });
}

export async function saveDeckExamContext(context: DeckExamContext): Promise<DeckExamContext> {
  if (!isTauriRuntime()) return context;
  return invoke<DeckExamContext>("save_deck_exam_context", { context });
}

export async function updateKpPriorities(updates: KpPriorityUpdateInput[]): Promise<number> {
  if (!isTauriRuntime()) return 0;
  return invoke<number>("update_kp_priorities", { updates });
}

export async function appendMissingKnowledgePoints(params: {
  deckId: string;
  documentId: string;
  knowledgePoints: SaveKnowledgePointInput[];
}): Promise<number> {
  if (!isTauriRuntime()) return 0;
  return invoke<number>("append_missing_knowledge_points", params);
}

export async function getPageImageDataUrl(
  documentId: string,
  pageNumber: number,
): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  return invoke<string | null>("get_page_image_data_url", { documentId, pageNumber });
}
