import type { QuoteFeed, QuoteRequest, QuoteSnapshot } from 'openalgo-charts';

type QuotesResponse = {
  quotes?: QuoteSnapshot[];
  message?: string;
};

/**
 * Batch quote source for the wishlist. The Worker resolves each symbol to an
 * Upstox instrument key and asks for every visible row in one LTP request, so
 * a long list costs one call per poll. The Analytics Token stays in the Worker.
 */
export class UpstoxQuoteFeed implements QuoteFeed {
  async getQuotes(request: QuoteRequest): Promise<QuoteSnapshot[]> {
    if (request.instruments.length === 0) return [];

    const params = new URLSearchParams();
    for (const { symbol, exchange } of request.instruments) {
      params.append('symbol', symbol);
      params.append('exchange', exchange || 'NSE');
    }

    const response = await fetch(`/api/quotes?${params.toString()}`, {
      signal: request.signal,
    });
    const payload = (await response.json()) as QuotesResponse;

    if (!response.ok) {
      throw new Error(payload.message ?? `Quotes request failed (${response.status})`);
    }

    return Array.isArray(payload.quotes) ? payload.quotes : [];
  }
}
