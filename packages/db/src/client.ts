import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "./generated/client.ts";

export type Database = PrismaClient;
export type Transaction = Prisma.TransactionClient;

export const createDatabase = (url: string): Database => new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

const hasCode = (error: unknown, code: string): boolean => error instanceof Prisma.PrismaClientKnownRequestError && error.code === code;
/** A unique rule was broken, for example because the same job is already active. */
export const isDuplicate = (error: unknown): boolean => hasCode(error, "P2002");
/** The record, or the project it belongs to, no longer exists. */
export const isMissing = (error: unknown): boolean => hasCode(error, "P2025") || hasCode(error, "P2003");
