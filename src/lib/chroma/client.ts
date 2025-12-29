import { ChromaClient } from "chromadb";
import { OpenAIEmbeddingFunction } from "@chroma-core/openai";

const COLLECTION_NAME = "podcast-transcripts";

const client = new ChromaClient({
  path: process.env.CHROMA_URL!,
  auth: {
    provider: "token",
    credentials: process.env.CHROMA_API_KEY!,
  },
  tenant: process.env.CHROMA_TENANT,
  database: process.env.CHROMA_DATABASE,
});

const embeddingFunction = new OpenAIEmbeddingFunction({
  apiKey: process.env.OPENAI_API_KEY!,
  modelName: "text-embedding-3-small",
});

export async function getCollection() {
  return client.getOrCreateCollection({
    name: COLLECTION_NAME,
    embeddingFunction,
    metadata: { "hnsw:space": "cosine" },
  });
}

export { client, embeddingFunction, COLLECTION_NAME };
