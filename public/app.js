const form = document.querySelector("#search-form");
const destinationInput = document.querySelector("#destination");
const dateInput = document.querySelector("#departure-date");
const calendarButton = document.querySelector("#calendar-button");
const searchButton = document.querySelector("#search-button");
const resultsSection = document.querySelector("#results-section");
const resultsTitle = document.querySelector("#results-title");
const resultsSubtitle = document.querySelector("#results-subtitle");
const resultCount = document.querySelector("#result-count strong");
const resultsList = document.querySelector("#results-list");
const searchStatus = document.querySelector("#search-status");
const resultsFootnote = document.querySelector("#results-footnote");
const turnstileContainer = document.querySelector("#turnstile-container");

const DEMO_MODE = document.body.dataset.mode === "demo";
let turnstileToken = "";
let turnstileSiteKey = "";
let turnstileWidgetId = null;

function localIsoDate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatDate(dateString) {
  if (!dateString || !/^\d{4}-\d{2}-\d{2}$/.test(dateString)) return dateString || "";
  const [year, month, day] = dateString.split("-").map(Number);
  return new Intl.DateTimeFormat("pt-BR").format(new Date(year, month - 1, day, 12));
}

const tomorrow = new Date();
tomorrow.setDate(tomorrow.getDate() + 1);
dateInput.value = localIsoDate(tomorrow);
dateInput.min = localIsoDate();

calendarButton.addEventListener("click", () => {
  try {
    if (typeof dateInput.showPicker === "function") {
      dateInput.showPicker();
    } else {
      dateInput.focus();
      dateInput.click();
    }
  } catch {
    dateInput.focus();
    dateInput.click();
  }
});

destinationInput.addEventListener("input", () => {
  destinationInput.value = destinationInput.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3);
});

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function formatDuration(minutes) {
  const value = Number(minutes);
  if (!Number.isFinite(value) || value < 0) return "Duração indisponível";
  const hours = Math.floor(value / 60);
  const mins = value % 60;
  return hours ? `${hours}h ${mins}min` : `${mins}min`;
}

function formatPrice(price) {
  if (!price || price.amount === undefined || !price.currencyCode) return "Preço indisponível";
  const amount = Number(price.amount);
  if (!Number.isFinite(amount)) return `${price.amount} ${price.currencyCode}`;
  try {
    return new Intl.NumberFormat("pt-BR", {
      style: "currency",
      currency: price.currencyCode,
      maximumFractionDigits: 2,
      minimumFractionDigits: 2
    }).format(amount);
  } catch {
    return `${price.currencyCode} ${amount.toFixed(2)}`;
  }
}

function formatAirportTime(date, time) {
  if (!date && !time) return "Horário indisponível";
  const displayDate = date ? formatDate(date) : "";
  if (!time) return escapeHtml(displayDate);
  return `${escapeHtml(time)}${displayDate ? ` · ${escapeHtml(displayDate)}` : ""}`;
}

function showStatus(message, kind = "") {
  searchStatus.hidden = !message;
  searchStatus.className = `search-status ${kind}`.trim();
  searchStatus.textContent = message;
}

function renderResults(data) {
  const results = Array.isArray(data.results) ? data.results : [];
  resultCount.textContent = String(results.length);
  resultsTitle.textContent = results.length ? "Conexões disponíveis" : "Nenhuma conexão encontrada";
  resultsSubtitle.textContent = `JPA → ${data.destination} · ${formatDate(data.departureDate)} · Comercializado pela LATAM · somente ida`;
  resultsList.innerHTML = "";

  if (!results.length) {
    resultsList.innerHTML = `
      <div class="empty-state">
        <strong>Nenhuma oferta comercializada pela LATAM foi encontrada</strong>
        <p>O Sabre não retornou ofertas para essa rota e data com o conteúdo disponível na conta atual. Experimente outra data ou outro código de destino.</p>
      </div>`;
    resultsFootnote.hidden = false;
    resultsFootnote.textContent = "A ausência de resultados não significa necessariamente que não existam voos programados. Significa que as fontes Sabre disponíveis para esta conta não retornaram ofertas correspondentes a esta busca.";
    return;
  }

  const fragment = document.createDocumentFragment();
  results.forEach((itinerary, index) => fragment.appendChild(createFlightCard(itinerary, index)));
  resultsList.appendChild(fragment);
  resultsFootnote.hidden = false;
  resultsFootnote.textContent = `${data.rawOfferCount} oferta(s) recebida(s) do Sabre; ${results.length} itinerário(s) diferente(s) exibido(s). Combinações de voos repetidas são agrupadas para evitar a exibição do mesmo itinerário em diferentes tarifas. Os horários são locais de cada aeroporto. Preços e disponibilidade podem mudar e devem ser confirmados antes da reserva.`;
}

function createFlightCard(itinerary, index) {
  const card = document.createElement("article");
  card.className = "flight-card";
  const segments = Array.isArray(itinerary.segments) ? itinerary.segments : [];
  const first = segments[0] || {};
  const last = segments[segments.length - 1] || {};
  const stops = Math.max(0, segments.length - 1);
  const routeCodes = [first.departureAirportCode, ...segments.map(segment => segment.arrivalAirportCode)].filter(Boolean);
  const routeLabel = routeCodes.join(" → ");
  const marketingCodes = [...new Set(segments.map(segment => segment.marketingAirlineCode).filter(Boolean))].join(" / ");

  const segmentMarkup = segments.map((segment) => {
    const marketingFlight = `${segment.marketingAirlineCode || ""}${segment.marketingFlightNumber || ""}`;
    const operatingFlight = `${segment.operatingAirlineCode || ""}${segment.operatingFlightNumber || ""}`;
    const operatorText = segment.operatingAirlineCode && segment.operatingAirlineCode !== segment.marketingAirlineCode
      ? `Operado por ${segment.operatingAirlineCode}${segment.operatingFlightNumber ? ` · ${segment.operatingFlightNumber}` : ""}`
      : "Operado pela companhia comercializadora";
    return `
      <div class="segment">
        <div class="segment-city"><strong>${escapeHtml(segment.departureAirportCode || "—")}</strong><span>${formatAirportTime(segment.departureDate, segment.departureTime)}</span></div>
        <div class="segment-meta"><strong>${escapeHtml(marketingFlight || operatingFlight || "Detalhes do voo")}</strong><span>${escapeHtml(segment.durationInMinutes ? formatDuration(segment.durationInMinutes) : "Duração do trecho indisponível")}</span></div>
        <div class="segment-city"><strong>${escapeHtml(segment.arrivalAirportCode || "—")}</strong><span>${formatAirportTime(segment.arrivalDate, segment.arrivalTime)}</span></div>
        <div class="segment-operator"><strong>${escapeHtml(operatorText)}</strong><span>${segment.aircraftTypeCode ? `Aeronave ${escapeHtml(segment.aircraftTypeCode)}` : ""}</span></div>
      </div>`;
  }).join("");

  const connectionLabel = stops === 0 ? "Sem escalas" : `${stops} ${stops === 1 ? "conexão" : "conexões"}`;
  const segmentLabel = `${segments.length} ${segments.length === 1 ? "trecho" : "trechos"}`;
  const validUntil = itinerary.validUntil
    ? `<span class="fact-pill">Oferta válida até ${escapeHtml(new Date(itinerary.validUntil).toLocaleString("pt-BR"))}</span>`
    : "";

  card.innerHTML = `
    <div class="flight-card-top">
      <div><span class="card-tag">Itinerário comercializado pela LATAM</span><div class="source-label" style="margin-top:7px">Opção ${index + 1} · ${escapeHtml(marketingCodes || "LATAM")}</div></div>
      <div class="card-price">${escapeHtml(formatPrice(itinerary.price))}<small>PREÇO DA OFERTA RETORNADA</small></div>
    </div>
    <div class="route-summary">
      <div class="route-endpoint"><strong>${escapeHtml(first.departureAirportCode || "JPA")}</strong><span>Partida</span></div>
      <div class="route-track"><span class="route-track-dot"></span><span class="route-track-label">${connectionLabel}</span><span class="route-track-dot"></span></div>
      <div class="route-endpoint" style="text-align:right"><strong>${escapeHtml(last.arrivalAirportCode || "—")}</strong><span>Chegada</span></div>
    </div>
    <div class="segment-list">${segmentMarkup}</div>
    <div class="card-bottom">
      <div class="card-facts">
        <span class="fact-pill">${segmentLabel}</span>
        <span class="fact-pill">${escapeHtml(formatDuration(itinerary.durationInMinutes))} de voo</span>
        ${validUntil}
      </div>
      <span class="source-label">${escapeHtml(itinerary.source || "Fonte Sabre")}</span>
    </div>`;
  card.setAttribute("aria-label", `Opção ${index + 1}: ${routeLabel}`);
  return card;
}

function createDemoResponse(destination, departureDate) {
  const shared = {
    departureDate,
    arrivalDate: departureDate,
    marketingAirlineCode: "LA",
    aircraftTypeCode: "320"
  };
  return {
    origin: "JPA",
    destination,
    departureDate,
    rawOfferCount: 3,
    resultCount: 2,
    results: [
      {
        offerId: "DEMO-OPTION-1",
        price: { amount: "1290.50", currencyCode: "BRL" },
        source: "DADOS DE DEMONSTRAÇÃO · apenas ilustrativos",
        durationInMinutes: 555,
        segments: [
          { ...shared, departureAirportCode: "JPA", departureTime: "06:30", arrivalAirportCode: "GRU", arrivalTime: "09:35", marketingFlightNumber: 3501, operatingAirlineCode: "LA", operatingFlightNumber: 3501, durationInMinutes: 185 },
          { ...shared, departureAirportCode: "GRU", departureTime: "11:10", arrivalAirportCode: destination, arrivalTime: "16:40", marketingFlightNumber: 8100, operatingAirlineCode: "XX", operatingFlightNumber: 8100, durationInMinutes: 370 }
        ]
      },
      {
        offerId: "DEMO-OPTION-2",
        price: { amount: "1478.90", currencyCode: "BRL" },
        source: "DADOS DE DEMONSTRAÇÃO · apenas ilustrativos",
        durationInMinutes: 565,
        segments: [
          { ...shared, departureAirportCode: "JPA", departureTime: "13:10", arrivalAirportCode: "BSB", arrivalTime: "15:55", marketingFlightNumber: 3555, operatingAirlineCode: "LA", operatingFlightNumber: 3555, durationInMinutes: 165 },
          { ...shared, departureAirportCode: "BSB", departureTime: "17:30", arrivalAirportCode: destination, arrivalTime: "22:10", marketingFlightNumber: 8200, operatingAirlineCode: "LA", operatingFlightNumber: 8200, durationInMinutes: 400 }
        ]
      }
    ],
    warnings: [],
    searchedAt: new Date().toISOString()
  };
}

async function loadTurnstileConfig() {
  if (DEMO_MODE) return;
  try {
    const response = await fetch("/api/config", { headers: { Accept: "application/json" } });
    if (!response.ok) return;
    const config = await response.json();
    if (!config.turnstileSiteKey) return;
    turnstileSiteKey = config.turnstileSiteKey;
    await loadTurnstileScript();
    turnstileWidgetId = window.turnstile.render(turnstileContainer, {
      sitekey: turnstileSiteKey,
      theme: "light",
      callback: token => { turnstileToken = token; },
      "expired-callback": () => { turnstileToken = ""; },
      "error-callback": () => { turnstileToken = ""; }
    });
  } catch (error) {
    console.warn("Não foi possível carregar a configuração do Turnstile.", error);
  }
}

function loadTurnstileScript() {
  return new Promise((resolve, reject) => {
    if (window.turnstile) return resolve();
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.defer = true;
    script.onload = resolve;
    script.onerror = reject;
    document.head.appendChild(script);
  });
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!form.reportValidity()) return;
  if (turnstileSiteKey && !turnstileToken) {
    showStatus("Conclua a verificação antes de fazer a busca.", "error");
    return;
  }

  const destination = destinationInput.value.trim().toUpperCase();
  const departureDate = dateInput.value;
  if (!/^[A-Z]{3}$/.test(destination)) {
    showStatus("Digite um código IATA válido de 3 letras, como GRU.", "error");
    destinationInput.focus();
    return;
  }
  if (!departureDate) {
    showStatus("Selecione uma data de partida no calendário.", "error");
    dateInput.focus();
    return;
  }

  resultsSection.hidden = false;
  resultsList.innerHTML = "";
  resultsFootnote.hidden = true;
  resultCount.textContent = "—";
  resultsTitle.textContent = DEMO_MODE ? "Preparando demonstração…" : "Consultando disponibilidade no Sabre…";
  resultsSubtitle.textContent = `JPA → ${destination} · ${formatDate(departureDate)}`;
  showStatus(DEMO_MODE
    ? "Carregando itinerários fictícios para demonstrar a interface."
    : "Buscando opções comercializadas pela LATAM com saída de JPA. Isso pode levar alguns instantes.");
  searchButton.disabled = true;
  searchButton.querySelector("span").textContent = "Buscando…";

  try {
    let data;
    if (DEMO_MODE) {
      await new Promise(resolve => setTimeout(resolve, 450));
      data = createDemoResponse(destination, departureDate);
    } else {
      const response = await fetch("/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ destination, departureDate, turnstileToken })
      });
      data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || data.message || `A busca falhou (${response.status}).`);
    }
    renderResults(data);
    showStatus(DEMO_MODE
      ? `Demonstração concluída · ${data.results.length} itinerários de exemplo para ${destination}.`
      : `Busca concluída · ${data.results.length} itinerário(s) diferente(s) encontrado(s) para ${destination}.`, "success");
  } catch (error) {
    resultCount.textContent = "—";
    resultsTitle.textContent = "Busca indisponível";
    resultsList.innerHTML = "";
    showStatus(error.message || "Não foi possível concluir a busca. Confira as configurações do Cloudflare e do Sabre e tente novamente.", "error");
  } finally {
    searchButton.disabled = false;
    searchButton.querySelector("span").textContent = "Buscar conexões LATAM";
    if (turnstileWidgetId !== null && window.turnstile) {
      window.turnstile.reset(turnstileWidgetId);
      turnstileToken = "";
    }
  }
});

if (DEMO_MODE && new URLSearchParams(window.location.search).get("autotest") === "1") {
  destinationInput.value = "MIA";
  setTimeout(() => form.requestSubmit(), 50);
}

loadTurnstileConfig();