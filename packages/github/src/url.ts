import { AbhayError } from "@abhay/core";

export interface Repository {
  owner: string;
  name: string;
  /** Normalized address without `.git`. */
  url: string;
}

const PATTERN = /^https:\/\/github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/;

/** Accepts only `https://github.com/<owner>/<repo>`. */
export function parseRepositoryUrl(input: string): Repository {
  const match = PATTERN.exec(input.trim());
  const owner = match?.[1];
  const name = match?.[2];
  if (!owner || !name || name === "." || name === ".." || name === ".git") {
    throw new AbhayError("invalid_repository_url", "Enter a public GitHub address such as https://github.com/owner/repository.");
  }
  return { owner, name, url: `https://github.com/${owner}/${name}` };
}
