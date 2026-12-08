import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPost } from '../functions/api/search.js';

const futureDate = '2099-12-31';

function flight(id, from, to, marketingNo, operator = 'LA', duration = 180) {
  return {
    id,
    departureAirportCode: from,
    departureDate: futureDate,
    departureTime: '08:00',
    arrivalAirportCode: to,
    arrivalDate: futureDate,
    arrivalTime: '11:00',
    marketingAirlineCode: 'LA',
    marketingFlightNumber: marketingNo,
    operatingAirlineCode: operator,
    operatingFlightNumber: marketingNo + 10,
    aircraftTypeCode: '320',
    durationInMinutes: duration
  };
}

function offer(id, journeyId, amount) {
  return {
    type: 'FlightOffer',
    id,
    totalPrice: { amount: String(amount), currencyCode: 'BRL' },
    source: { provider: 'Sabre', distributionModel: 'ATPCO' },
    journeyRefs: [journeyId]
  };
}

test('search pins JPA, filters LATAM marketing carrier and normalizes connections', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  const payload = {
    timestamp: '2099-12-01T10:00:00Z',
    flights: [
      flight('f1', 'JPA', 'GRU', 3101, 'LA', 190),
      flight('f2', 'GRU', 'MIA', 8190, 'XX', 510),
      flight('f3', 'JPA', 'BSB', 3201, 'LA', 150),
      flight('f4', 'BSB', 'MIA', 8201, 'LA', 480)
    ],
    journeys: [
      { id: 'j1', flightRefs: ['f1', 'f2'] },
      { id: 'j2', flightRefs: ['f3', 'f4'] }
    ],
    offers: [
      offer('o1', 'j1', 1199.90),
      offer('o2', 'j1', 1299.90),
      offer('o3', 'j2', 1399.90)
    ]
  };

  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).endsWith('/v2/auth/token')) {
      return Response.json({ access_token: 'test-access-token', expires_in: 3600 });
    }
    if (String(url).endsWith('/v1/offers/flightShop')) {
      return Response.json(payload);
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  try {
    const response = await onRequestPost({
      request: new Request('https://example.test/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ destination: 'MIA', departureDate: futureDate })
      }),
      env: {
        SABRE_CLIENT_ID: 'test-client',
        SABRE_CLIENT_SECRET: 'test-secret',
        SABRE_ENV: 'cert',
        LATAM_MARKETING_CODES: 'LA'
      }
    });

    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.origin, 'JPA');
    assert.equal(result.destination, 'MIA');
    assert.equal(result.rawOfferCount, 3);
    assert.equal(result.resultCount, 2, 'duplicate itinerary fares should collapse into one result');
    assert.equal(result.results[0].price.amount, '1199.9');
    assert.equal(result.results[0].segments[0].departureAirportCode, 'JPA');
    assert.equal(result.results[0].segments[1].operatingAirlineCode, 'XX', 'codeshare operator is retained');

    const searchCall = calls.find(call => call.url.endsWith('/v1/offers/flightShop'));
    assert.ok(searchCall, 'Flight Shop endpoint should be called');
    const requestBody = JSON.parse(searchCall.options.body);
    assert.equal(requestBody.journeys[0].departureLocation.airportCode, 'JPA');
    assert.equal(requestBody.journeys[0].arrivalLocation.airportCode, 'MIA');
    assert.deepEqual(requestBody.airlines.marketingAirlinesFilter.airlineCodes, ['LA']);
    assert.equal(requestBody.processingOptions.limitNumberOfOffers, 1000);
    assert.match(searchCall.options.headers.Authorization, /^Bearer /);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('rejects invalid destination before making any Sabre request', async () => {
  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => { called = true; throw new Error('should not be called'); };
  try {
    const response = await onRequestPost({
      request: new Request('https://example.test/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ destination: 'MIAMI', departureDate: futureDate })
      }),
      env: {}
    });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /3 letras/);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});