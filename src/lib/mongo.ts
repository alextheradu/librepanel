import { MongoClient, ObjectId, type Db, type Document } from "mongodb";
import { env } from "./env";
import { HttpError } from "./errors";

const globalForMongo = globalThis as unknown as { __lpMongo?: Promise<MongoClient> };

function client(): Promise<MongoClient> {
  if (!globalForMongo.__lpMongo) {
    const pending = new MongoClient(env.mongoUri, {
      appName: "librepanel",
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 5000,
    }).connect();
    // Do not cache a failed connection attempt forever.
    pending.catch(() => {
      if (globalForMongo.__lpMongo === pending) globalForMongo.__lpMongo = undefined;
    });
    globalForMongo.__lpMongo = pending;
  }
  return globalForMongo.__lpMongo;
}

/** Database named in MONGO_URI (LibreChat's default is `LibreChat`). */
export async function db(): Promise<Db> {
  return (await client()).db();
}

export async function collection<T extends Document = Document>(name: string) {
  return (await db()).collection<T>(name);
}

export function toObjectId(id: string): ObjectId {
  if (!ObjectId.isValid(id) || String(new ObjectId(id)) !== id.toLowerCase()) {
    throw new HttpError(400, "Invalid id");
  }
  return new ObjectId(id);
}

export { ObjectId };
