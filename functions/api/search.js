const TOKEN_SKEW_MS = 60_000;
let tokenCache = null;
let tokenRequestInFlight = null;

function json(data, status = 200) {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

function getSabreBase(env) {
  const environment = String(env.SABRE_ENV || "cert").toLowerCase();
  if (environment === "prod" || environment === "production") {
    return "https://api.platform.sabre.com";
  }
  if (environment === "cert" || environment === "test" || environment === "sandbox") {
    return "https://api.cert.platform.sabre.com";
  }
  throw new Error("A variável SABRE_ENV deve ser 'cert' ou 'prod'.");
}

function parseJsonSafely(text) {
  try { return JSON.parse(text); } catch { return null; }
}

async function verifyTurnstile(request, body, env) {
  if (!env.TURNSTILE_SECRET_KEY) return;
  if (!body.turnstileToken) {
    throw new Error("Conclua a verificação e tente novamente.");
  }
  const form = new URLSearchParams({
    secret: env.TURNSTILE_SECRET_KEY,
    response: body.turnstileToken
  });
  const clientIp = request.headers.get("CF-Connecting-IP");
  if (clientIp) form.set("remoteip", clientIp);

  const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.success) {
    throw new Error("A verificação falhou. Atualize o desafio e tente novamente.");
  }
}

async function getSabreToken(env, baseUrl) {
  const now = Date.now();
  if (tokenCache && tokenCache.expiresAt - TOKEN_SKEW_MS > now) {
    return tokenCache.accessToken;
  }
  if (tokenRequestInFlight) return tokenRequestInFlight;

  tokenRequestInFlight = (async () => {
    const clientId = env.SABRE_CLIENT_ID;
    const clientSecret = env.SABRE_CLIENT_SECRET;
    if (!clientId || !clientSecret) {
      throw new Error("As credenciais do Sabre não foram configuradas. Defina SABRE_CLIENT_ID e SABRE_CLIENT_SECRET nas configurações do Cloudflare Pages.");
    }

    const basic = btoa(`${clientId}:${clientSecret}`);
    const response = await fetch(`${baseUrl}/v2/auth/token`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${basic}`,
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json"
      },
      body: new URLSearchParams({ grant_type: "client_credentials" })
    });
    const raw = await response.text();
    const data = parseJsonSafely(raw) || {};
    if (!response.ok || !data.access_token) {
      const detail = data.error_description || data.error || data.message || `HTTP ${response.status}`;
      throw new Error(`Falha na autenticação do Sabre: ${detail}`);
    }

    const expiresInSeconds = Number(data.expires_in) || 3600;
    tokenCache = {
      accessToken: data.access_token,
      expiresAt: Date.now() + expiresInSeconds * 1000
    };
    return tokenCache.accessToken;
  })();

  try {
    return await tokenRequestInFlight;
  } finally {
    tokenRequestInFlight = null;
  }
}

function isValidDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function localTodayInBrazil() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
}

function normalizeOffers(payload, allowedMarketingCodes) {
  const flights = Array.isArray(payload.flights) ? payload.flights : [];
  const journeys = Array.isArray(payload.journeys) ? payload.journeys : [];
  const offers = Array.isArray(payload.offers) ? payload.offers : [];
  const flightsById = new Map(flights.map(flight => [flight.id, flight]));
  const journeysById = new Map(journeys.map(journey => [journey.id, journey]));
  const bestByItinerary = new Map();

  for (const offer of offers) {
    const journeyRefs = Array.isArray(offer.journeyRefs) ? offer.journeyRefs : [];
    const segments = journeyRefs.flatMap(journeyId => {
      const journey = journeysById.get(journeyId);
      return Array.isArray(journey?.flightRefs)
        ? journey.flightRefs.map(flightId => flightsById.get(flightId)).filter(Boolean)
        : [];
    });
    if (!segments.length) continue;

    // A LATAM-marketed itinerary may include another carrier operating a codeshare segment.
    const hasLatamMarketingSegment = segments.some(segment =>
      allowedMarketingCodes.includes(String(segment.marketingAirlineCode || "").toUpperCase())
    );
    if (!hasLatamMarketingSegment) continue;

    const normalizedSegments = segments.map(segment => ({
      departureAirportCode: segment.departureAirportCode,
      departureDate: segment.departureDate,
      departureTime: segment.departureTime,
      arrivalAirportCode: segment.arrivalAirportCode,
      arrivalDate: segment.arrivalDate,
      arrivalTime: segment.arrivalTime,
      marketingAirlineCode: segment.marketingAirlineCode,
      marketingFlightNumber: segment.marketingFlightNumber,
      operatingAirlineCode: segment.operatingAirlineCode,
      operatingFlightNumber: segment.operatingFlightNumber,
      aircraftTypeCode: segment.aircraftTypeCode,
      durationInMinutes: Number(segment.durationInMinutes) || 0
    }));

    const itineraryKey = normalizedSegments.map(segment => [
      segment.marketingAirlineCode,
      segment.marketingFlightNumber,
      segment.departureAirportCode,
      segment.arrivalAirportCode,
      segment.departureDate,
      segment.departureTime
    ].join("-")).join("|");
    const price = offer.totalPrice || null;
    const amount = price && Number.isFinite(Number(price.amount)) ? Number(price.amount) : Number.POSITIVE_INFINITY;
    const current = bestByItinerary.get(itineraryKey);
    if (current && current.sortAmount <= amount) continue;

    bestByItinerary.set(itineraryKey, {
      sortAmount: amount,
      itinerary: {
        offerId: offer.id || null,
        price,
        source: [offer.source?.provider, offer.source?.distributionModel].filter(Boolean).join(" · ") || null,
        validUntil: offer.validUntil || null,
        durationInMinutes: normalizedSegments.reduce((sum, segment) => sum + segment.durationInMinutes, 0),
        segments: normalizedSegments
      }
    });
  }

  return [...bestByItinerary.values()]
    .map(entry => entry.itinerary)
    .sort((a, b) => {
      const priceA = Number(a.price?.amount);
      const priceB = Number(b.price?.amount);
      if (Number.isFinite(priceA) && Number.isFinite(priceB)) return priceA - priceB;
      if (Number.isFinite(priceA)) return -1;
      if (Number.isFinite(priceB)) return 1;
      return a.durationInMinutes - b.durationInMinutes;
    });
}

export async function onRequestPost({ request, env }) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "O corpo da solicitação deve conter um JSON válido." }, 400);
  }

  const destination = String(body.destination || "").trim().toUpperCase();
  const departureDate = String(body.departureDate || "").trim();
  if (!/^[A-Z]{3}$/.test(destination)) {
    return json({ error: "Digite um código IATA válido de 3 letras, como GRU." }, 400);
  }
  if (!isValidDate(departureDate)) {
    return json({ error: "Digite uma data de partida válida." }, 400);
  }
  if (departureDate < localTodayInBrazil()) {
    return json({ error: "A data de partida não pode estar no passado (horário de Brasília)." }, 400);
  }

  try {
    await verifyTurnstile(request, body, env);
    const baseUrl = getSabreBase(env);
    const allowedMarketingCodes = String(env.LATAM_MARKETING_CODES || "LA")
      .split(",")
      .map(code => code.trim().toUpperCase())
      .filter(code => /^[A-Z0-9]{2,3}$/.test(code));
    if (!allowedMarketingCodes.length) {
      throw new Error("LATAM_MARKETING_CODES deve conter um ou mais códigos de companhia aérea, como LA.");
    }

    const accessToken = await getSabreToken(env, baseUrl);
    const searchRequest = {
      journeys: [{
        departureLocation: { airportCode: "JPA" },
        arrivalLocation: { airportCode: destination },
        departureDate
      }],
      travelers: [{ passengerTypeCode: "ADT" }],
      airlines: {
        marketingAirlinesFilter: { airlineCodes: allowedMarketingCodes }
      },
      processingOptions: {
        limitNumberOfOffers: 1000,
        ...(env.SABRE_PCC ? { pseudoCityCode: env.SABRE_PCC } : {})
      }
    };

    const response = await fetch(`${baseUrl}/v1/offers/flightShop`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        Accept: "application/json"
      },
      body: JSON.stringify(searchRequest)
    });
    const raw = await response.text();
    const data = parseJsonSafely(raw) || {};
    if (!response.ok) {
      const sabreError = data.errors?.[0]?.message || data.error_description || data.message || `HTTP ${response.status}`;
      return json({ error: `Falha na busca de voos do Sabre: ${sabreError}` }, 502);
    }
    if (Array.isArray(data.errors) && data.errors.length) {
      const details = data.errors.map(item => item.message || item.code).filter(Boolean).join("; ");
      return json({ error: `O Sabre retornou um erro na busca: ${details || "Revise a configuração da sua conta Sabre."}` }, 502);
    }

    const results = normalizeOffers(data, allowedMarketingCodes);
    return json({
      origin: "JPA",
      destination,
      departureDate,
      airlineFilter: allowedMarketingCodes,
      rawOfferCount: Array.isArray(data.offers) ? data.offers.length : 0,
      resultCount: results.length,
      results,
      warnings: Array.isArray(data.warnings) ? data.warnings : [],
      searchedAt: data.timestamp || new Date().toISOString()
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Erro inesperado durante a busca.";
    const status = /credentials are missing|SABRE_ENV|LATAM_MARKETING_CODES/.test(message) ? 500 : 502;
    return json({ error: message }, status);
  }
}