import type { Agent } from 'node:http';
/** URL proxy http(s) atau socks → agent. */
export declare const createProxyAgent: (url: string) => Promise<Agent>;
