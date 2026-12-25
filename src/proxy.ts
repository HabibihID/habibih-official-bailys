import type { Agent } from 'node:http'

/** URL proxy http(s) atau socks → agent. */
export const createProxyAgent = async (url: string): Promise<Agent> => {
	const protocol = URL.canParse(url) ? new URL(url).protocol : ''
	if (/^https?:$/.test(protocol)) return new (await import('https-proxy-agent')).HttpsProxyAgent(url)
	if (/^socks[45]?[ah]?:$/.test(protocol)) return new (await import('socks-proxy-agent')).SocksProxyAgent(url)
	throw new TypeError('[habibih] format proxy salah. Contoh: http://user:pass@host:8080 atau socks5h://host:1080')
}
