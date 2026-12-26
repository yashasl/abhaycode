import { Agent, type AgentOptions } from "node:https";

export function createAgent(timeout: number): Agent {
  const options: AgentOptions = { timeout, rejectUnauthorized: false };
  return new Agent(options);
}
