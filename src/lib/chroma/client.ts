import { CloudClient } from "chromadb";
import { OpenAIEmbeddingFunction } from "@chroma-core/openai";

const COLLECTION_NAME = "podcast-transcripts";

const client = new CloudClient({
  tenant: process.env.CHROMA_TENANT!,
  database: process.env.CHROMA_DATABASE!,
  apiKey: process.env.CHROMA_API_KEY!,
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
