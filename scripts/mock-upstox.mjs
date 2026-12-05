import http from 'node:http';

const PORT = 5050;
const now = Math.floor(Date.now() / 1000);
const INTERVAL = 15 * 60;
const lastTime = Math.floor(now / INTERVAL) * INTERVAL;
const bars = [];
let price = 24_350;

for (let index = 499; index >= 0; index -= 1) {
  const time = lastTime - index * INTERVAL;
  const open = price;
  const close = open + ((index % 7) - 3) * 4 + (index % 3) * 2;
  const high = Math.max(open, close) + 8;
  const low = Math.min(open, close) - 8;
  price = close;
  bars.push([
    new Date(time * 1000).toISOString(),
    Number(open.toFixed(2)),
    Number(high.toFixed(2)),
    Number(low.toFixed(2)),
    Number(close.toFixed(2)),
    50_000 + index * 10,
    0,
  ]);
}

let tick = bars.at(-1)[4];

function send(response, body, status = 200) {
  response.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
  });
  response.end(JSON.stringify(body));
}

const server = http.createServer((request, response) => {
  const url = new URL(request.url ?? '/', `http://${request.headers.host}`);

  if (url.pathname.startsWith('/v3/historical-candle/intraday/')) {
    send(response, { status: 'success', data: { candles: bars.slice(-12) } });
    return;
  }

  if (url.pathname.startsWith('/v3/historical-candle/')) {
    send(response, { status: 'success', data: { candles: bars } });
    return;
  }

  if (url.pathname === '/v3/market-quote/ltp') {
    tick += 4;
    send(response, {
      status: 'success',
      data: {
        'NSE_INDEX:Nifty 50': {
          last_price: Number(tick.toFixed(2)),
          instrument_token: 'NSE_INDEX|Nifty 50',
          ltq: 75,
          volume: 1_000_000,
          cp: 24_300,
        },
      },
    });
    return;
  }

  if (url.pathname === '/v2/instruments/search') {
    send(response, {
      status: 'success',
      data: [
        {
          name: 'NIFTY 50',
          segment: 'NSE_INDEX',
          exchange: 'NSE',
          instrument_key: 'NSE_INDEX|Nifty 50',
          trading_symbol: 'NIFTY 50',
          short_name: 'NIFTY 50',
        },
        {
          name: 'RELIANCE INDUSTRIES LTD',
          segment: 'NSE_EQ',
          exchange: 'NSE',
          instrument_key: 'NSE_EQ|INE002A01018',
          trading_symbol: 'RELIANCE',
          short_name: 'Reliance',
        },
      ],
    });
    return;
  }

  send(response, { status: 'error', message: `Unknown path ${url.pathname}` }, 404);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Mock Upstox API on http://127.0.0.1:${PORT}`);
});
