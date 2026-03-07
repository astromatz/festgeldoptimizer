import { useState, useEffect, useCallback, useRef } from "react";

// ============================================================
// BERECHNUNGS-ENGINE
// ============================================================

const TAX_RATE = 0.26375;

function calcTax(interest, taxFreeRemaining) {
  if (taxFreeRemaining >= interest) return { tax: 0, taxFreeUsed: interest };
  const taxable = interest - taxFreeRemaining;
  return { tax: taxable * TAX_RATE, taxFreeUsed: taxFreeRemaining };
}

// Findet den passenden Zinssatz für eine Laufzeit.
// Bevorzugt exakten Treffer, fällt dann auf nächst-kürzere verfügbare Laufzeit zurück,
// zuletzt auf die längste vorhandene Laufzeit.
function lookupRate(rates, dur) {
  if (rates[dur] != null) return rates[dur];
  const keys = Object.keys(rates).map(Number).sort((a, b) => b - a);
  for (const k of keys) {
    if (k <= dur && rates[k] != null) return rates[k];
  }
  return rates[keys[keys.length - 1]] || 0;
}

function rollStrategy(capital, rates, years, taxFree, rollYears) {
  let current = capital;
  let totalTaxFreeUsed = 0;
  const yearlyValues = [capital];
  const periods = [];
  let t = 0;

  while (t < years) {
    const dur = Math.min(rollYears, years - t);
    const rate = lookupRate(rates, dur);
    const interest = current * rate * dur;
    const taxFreeAvail = Math.max(0, taxFree - totalTaxFreeUsed);
    const { tax, taxFreeUsed } = calcTax(interest, taxFreeAvail);
    totalTaxFreeUsed += taxFreeUsed;
    const netInterest = interest - tax;
    current = current + netInterest;
    periods.push({ start: t, end: t + dur, capital: current - netInterest, interest, tax, netInterest, rate, dur });
    t += dur;
    for (let y = t - dur + 1; y <= t; y++) {
      if (y <= years) yearlyValues[y] = current - netInterest + (netInterest / dur) * (y - (t - dur));
    }
    yearlyValues[t] = current;
  }
  return { endValue: current, yearlyValues: interpolateYearly(yearlyValues, years), periods };
}

function interpolateYearly(vals, years) {
  const result = [];
  for (let y = 0; y <= years; y++) {
    result[y] = vals[y] !== undefined ? vals[y] : result[y - 1] || vals[0];
  }
  return result;
}

function ladderStrategy(capital, rates, years, taxFree, ladderYears) {
  const tranches = ladderYears.filter(y => y <= years);
  if (tranches.length === 0) return rollStrategy(capital, rates, years, taxFree, 1);
  const trancheSize = capital / tranches.length;
  let totalEnd = 0;
  const allYearlyValues = new Array(years + 1).fill(0);

  tranches.forEach(dur => {
    const res = rollStrategy(trancheSize, rates, years, taxFree / tranches.length, dur);
    totalEnd += res.endValue;
    res.yearlyValues.forEach((v, i) => { allYearlyValues[i] += v; });
  });
  return { endValue: totalEnd, yearlyValues: allYearlyValues, periods: [] };
}

function fullTermStrategy(capital, rates, years, taxFree) {
  const rate = lookupRate(rates, years);
  const interest = capital * rate * years;
  const { tax } = calcTax(interest, taxFree);
  const netInterest = interest - tax;
  const endValue = capital + netInterest;
  const yearlyValues = [];
  for (let y = 0; y <= years; y++) {
    if (y < years) yearlyValues[y] = capital;
    else yearlyValues[y] = endValue;
  }
  return { endValue, yearlyValues, periods: [] };
}

function dynamicOptimize(capital, rates, years, taxFree) {
  const possibilities = [1, 2, 3, 4, 5, 6, 10];
  let best = null;
  // Try all single roll strategies
  for (const r of possibilities) {
    if (r <= years) {
      const res = rollStrategy(capital, rates, years, taxFree, r);
      if (!best || res.endValue > best.endValue) {
        best = { ...res, label: `${r}J-Rollen`, rollYears: r };
      }
    }
  }
  // Try combinations of 2 roll periods
  for (const r1 of possibilities) {
    for (const r2 of possibilities) {
      if (r1 !== r2 && r1 <= years && r2 <= years) {
        // Try 50/50 split
        const half = capital / 2;
        const res1 = rollStrategy(half, rates, years, taxFree / 2, r1);
        const res2 = rollStrategy(half, rates, years, taxFree / 2, r2);
        const combined = {
          endValue: res1.endValue + res2.endValue,
          yearlyValues: res1.yearlyValues.map((v, i) => v + (res2.yearlyValues[i] || 0)),
          periods: [],
          label: `${r1}J+${r2}J Mix`,
        };
        if (combined.endValue > best.endValue) best = combined;
      }
    }
  }
  return best;
}

// ============================================================
// LIQUIDITÄTS-OPTIMIERTE TREPPE
// Findet die beste asymmetrische 3-Tranchen-Sequenz mit jährlichen Auszahlungen
// ============================================================

function calcTrancheSequence(capital, rates, years, taxFree, sequence) {
  // sequence: [{start, dur}, ...] – eine Tranche mit Startjahr + Laufzeit-Kette
  let current = capital;
  let totalTaxFreeUsed = 0;
  const yearlyValues = new Array(years + 1).fill(null);
  yearlyValues[0] = capital;
  let t = 0;
  const periods = [];

  for (const dur of sequence) {
    if (t >= years) break;
    const actualDur = Math.min(dur, years - t);
    const rate = lookupRate(rates, actualDur);
    const interest = current * rate * actualDur;
    const taxFreeAvail = Math.max(0, taxFree - totalTaxFreeUsed);
    const { tax, taxFreeUsed } = calcTax(interest, taxFreeAvail);
    totalTaxFreeUsed += taxFreeUsed;
    const netInterest = interest - tax;
    current += netInterest;
    periods.push({ start: t, end: t + actualDur, capital: current - netInterest, netInterest, rate, dur: actualDur });
    const prev = current - netInterest;
    for (let y = t + 1; y <= t + actualDur && y <= years; y++) {
      yearlyValues[y] = prev + (netInterest / actualDur) * (y - t);
    }
    t += actualDur;
  }
  // fill any remaining
  for (let y = 0; y <= years; y++) {
    if (yearlyValues[y] === null) yearlyValues[y] = yearlyValues[y - 1] || capital;
  }
  return { endValue: current, yearlyValues, periods };
}

function liquidityOptimize(capital, rates, years, taxFree) {
  // Build all sequences of durations that sum to `years` using steps 1-6
  // For 3 tranches: tranche i starts at year (i) so we need sequences where
  // tranche A ends at year 1 or 2 or 3..., tranche B one year later, etc.
  // Goal: at least one tranche matures every year from year 1 to years
  // Approach: enumerate all 3-tranche splits where each tranche gets sequences
  // summing to `years`, and together they cover every year 1..years

  const steps = [1, 2, 3, 4, 5, 6];
  const numTranches = 3;

  // Build all sequences of length summing to `years` from steps
  function buildSequences(remaining, maxLen) {
    if (remaining === 0) return [[]];
    if (maxLen === 0) return [];
    const result = [];
    for (const s of steps) {
      if (s <= remaining) {
        for (const rest of buildSequences(remaining - s, maxLen - 1)) {
          result.push([s, ...rest]);
        }
      }
    }
    return result;
  }

  const allSeqs = buildSequences(years, Math.ceil(years));

  // For each sequence, compute the set of maturity years
  function maturityYears(seq) {
    const maturities = new Set();
    let t = 0;
    for (const d of seq) { t += d; maturities.add(t); }
    return maturities;
  }

  // Find best combination of 3 sequences that together cover every year 1..years
  let best = null;
  let bestLabel = "";

  // For performance: prefilter sequences that have at least one maturity <= 3
  const earlySeqs = allSeqs.filter(s => {
    const m = maturityYears(s);
    return [...m].some(y => y <= Math.ceil(years / numTranches) + 1);
  });

  const seqsToTry = earlySeqs.length > 0 ? earlySeqs : allSeqs;
  // Cap for performance
  const cap = Math.min(seqsToTry.length, 40);

  for (let i = 0; i < Math.min(seqsToTry.length, cap); i++) {
    for (let j = 0; j < Math.min(seqsToTry.length, cap); j++) {
      for (let k = 0; k < Math.min(seqsToTry.length, cap); k++) {
        const seqA = seqsToTry[i];
        const seqB = seqsToTry[j];
        const seqC = seqsToTry[k];

        // Check coverage: union of maturities must include every year 1..years
        const mA = maturityYears(seqA);
        const mB = maturityYears(seqB);
        const mC = maturityYears(seqC);
        const allMaturities = new Set([...mA, ...mB, ...mC]);
        let covered = true;
        for (let y = 1; y <= years; y++) {
          if (!allMaturities.has(y)) { covered = false; break; }
        }
        if (!covered) continue;

        // Calculate combined endValue
        const share = capital / numTranches;
        const tfShare = taxFree / numTranches;
        const rA = calcTrancheSequence(share, rates, years, tfShare, seqA);
        const rB = calcTrancheSequence(share, rates, years, tfShare, seqB);
        const rC = calcTrancheSequence(share, rates, years, tfShare, seqC);
        const endValue = rA.endValue + rB.endValue + rC.endValue;
        const yearlyValues = rA.yearlyValues.map((v, idx) =>
          v + (rB.yearlyValues[idx] || 0) + (rC.yearlyValues[idx] || 0)
        );

        if (!best || endValue > best.endValue) {
          best = { endValue, yearlyValues, periods: [], seqA, seqB, seqC, maturities: allMaturities };
          bestLabel = `Treppe ${seqA.join("-")} / ${seqB.join("-")} / ${seqC.join("-")}`;
        }
      }
    }
  }

  if (!best) {
    // Fallback to equal ladder
    return { ...ladderStrategy(capital, rates, years, taxFree, [1, 2, 3]), label: "1-2-3J Treppe (Fallback)", seqA: [1,2,3], seqB: [2,1,3], seqC: [3,3] };
  }
  best.label = bestLabel;
  return best;
}

// ============================================================
// FREIE STÜCKELUNG – berechnet vom Nutzer definierte Tranchen
// ============================================================

function calcCustomStrategy(tranches, rates, years, taxFree) {
  // tranches: [{amount, sequence: [dur1, dur2, ...]}, ...]
  const totalCapital = tranches.reduce((s, t) => s + t.amount, 0);
  if (totalCapital === 0) return null;
  const tfShare = (t) => (t.amount / totalCapital) * taxFree;

  let totalEnd = 0;
  const allYearly = new Array(years + 1).fill(0);
  const allPeriods = [];

  for (const tranche of tranches) {
    if (!tranche.amount || !tranche.sequence || tranche.sequence.length === 0) continue;
    const res = calcTrancheSequence(tranche.amount, rates, years, tfShare(tranche), tranche.sequence);
    totalEnd += res.endValue;
    res.yearlyValues.forEach((v, i) => { allYearly[i] += v; });
    allPeriods.push(...res.periods.map(p => ({ ...p, tranche: tranche.label })));
  }

  const profit = totalEnd - totalCapital;
  const returnPct = totalCapital > 0 ? (profit / totalCapital) * 100 : 0;
  return { endValue: totalEnd, yearlyValues: allYearly, periods: allPeriods, profit, returnPct, capital: totalCapital };
}

function calcBreakEvens(rates, years) {
  const breakEvens = [];
  const durations = Object.keys(rates).map(Number).filter(d => d > 1 && d <= years).sort((a, b) => a - b);
  for (const dur of durations) {
    const shorter = dur - 1;
    const rateLong = lookupRate(rates, dur);
    const rateShorter = lookupRate(rates, shorter);
    // For N-year: capital * rateN * N after tax
    // vs rolling shorter: need to find what rate would tie them
    const longReturn = rateLong * dur;
    const shortCompound = Math.pow(1 + rateShorter, dur) - 1;
    const diff = longReturn - shortCompound;
    breakEvens.push({
      dur, rateLong, rateShorter,
      shorter,
      advantage: diff,
      text: diff >= 0
        ? `${dur}J-Festgeld (+${(diff * 100).toFixed(3)}% Vorteil vs. ${shorter}J-Rollen)`
        : `${shorter}J-Rollen (+${(-diff * 100).toFixed(3)}% Vorteil vs. ${dur}J-Festgeld)`
    });
  }
  return breakEvens;
}

function runAllStrategies(capital, rates, years, taxFree, inflation) {
  const inflAdj = (val) => val / Math.pow(1 + inflation, years);

  const s1 = rollStrategy(capital, rates, years, taxFree, 1);
  s1.name = "1J-Rollen"; s1.id = "s1"; s1.color = "#60a5fa";

  const s2 = ladderStrategy(capital, rates, years, taxFree, [1, 2, 3]);
  s2.name = "1-2-3J Treppe"; s2.id = "s2"; s2.color = "#a78bfa";

  const s3 = fullTermStrategy(capital, rates, years, taxFree);
  s3.name = `${years}J Festgeld`; s3.id = "s3"; s3.color = "#f472b6";

  const s4 = ladderStrategy(capital, rates, years, taxFree, [2, 4, Math.min(6, years)]);
  s4.name = "2-4-6J Treppe"; s4.id = "s4"; s4.color = "#fb923c";

  const s5 = dynamicOptimize(capital, rates, years, taxFree);
  s5.name = s5.label || "Optimum"; s5.id = "s5"; s5.color = "#4ade80";

  const s6raw = liquidityOptimize(capital, rates, years, taxFree);
  const s6 = { ...s6raw };
  s6.name = "Liquiditäts-Optimum"; s6.id = "s6"; s6.color = "#fbbf24";

  const strategies = [s1, s2, s3, s4, s5, s6];
  strategies.forEach(s => {
    s.realEndValue = inflAdj(s.endValue);
    s.profit = s.endValue - capital;
    s.realProfit = s.realEndValue - capital;
    s.returnPct = (s.profit / capital) * 100;
  });

  const best = strategies.reduce((a, b) => a.endValue > b.endValue ? a : b);
  best.isBest = true;

  return { strategies, best, breakEvens: calcBreakEvens(rates, years) };
}

// ============================================================
// NATIVE SVG CHART COMPONENT (kein externes Plotly nötig)
// ============================================================
function LineChart({ strategies, years, capital }) {
  const [tooltip, setTooltip] = useState(null);
  const [hoveredYear, setHoveredYear] = useState(null);
  const svgRef = useRef(null);

  const W = 860, H = 320;
  const PAD = { top: 16, right: 20, bottom: 44, left: 82 };
  const chartW = W - PAD.left - PAD.right;
  const chartH = H - PAD.top - PAD.bottom;

  const allValues = strategies.flatMap(s => s.yearlyValues || []);
  const minVal = Math.min(...allValues) * 0.999;
  const maxVal = Math.max(...allValues) * 1.001;

  const xScale = (yr) => (yr / years) * chartW;
  const yScale = (v) => chartH - ((v - minVal) / (maxVal - minVal)) * chartH;

  const fmtY = (v) => {
    if (v >= 1000000) return (v / 1000000).toFixed(1) + "M";
    if (v >= 1000) return Math.round(v / 1000) + "k";
    return Math.round(v);
  };

  const yTicks = 5;
  const yTickVals = Array.from({ length: yTicks + 1 }, (_, i) =>
    minVal + (i / yTicks) * (maxVal - minVal)
  );

  const pathD = (s) => {
    const pts = (s.yearlyValues || []).map((v, i) => `${i === 0 ? "M" : "L"}${xScale(i).toFixed(1)},${yScale(v).toFixed(1)}`);
    return pts.join(" ");
  };

  const handleMouseMove = (e) => {
    if (!svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const svgX = ((e.clientX - rect.left) / rect.width) * W - PAD.left;
    const rawYear = (svgX / chartW) * years;
    const yr = Math.max(0, Math.min(years, Math.round(rawYear)));
    setHoveredYear(yr);
    setTooltip({
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      year: yr,
      values: strategies.map(s => ({ name: s.name, color: s.color, isBest: s.isBest, value: s.yearlyValues?.[yr] ?? 0 }))
    });
  };

  return (
    <div style={{ position: "relative", width: "100%", userSelect: "none" }}>
      {/* Legend */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: "10px 18px", marginBottom: 12, fontSize: 12 }}>
        {strategies.map(s => (
          <div key={s.id} style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <svg width="24" height="4">
              <line x1="0" y1="2" x2="24" y2="2" stroke={s.color} strokeWidth={s.isBest ? 3 : 1.5}
                strokeDasharray={s.isBest ? "none" : "4,3"} />
            </svg>
            <span style={{ color: s.isBest ? "#f1f5f9" : "#94a3b8", fontWeight: s.isBest ? 600 : 400 }}>
              {s.isBest ? "🏆 " : ""}{s.name}
            </span>
          </div>
        ))}
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        style={{ width: "100%", height: "auto", cursor: "crosshair", display: "block" }}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => { setTooltip(null); setHoveredYear(null); }}
      >
        {/* Background */}
        <rect x={PAD.left} y={PAD.top} width={chartW} height={chartH} fill="rgba(15,20,40,0.5)" rx="6" />

        {/* Y-grid + labels */}
        {yTickVals.map((v, i) => {
          const y = PAD.top + yScale(v);
          return (
            <g key={i}>
              <line x1={PAD.left} y1={y} x2={PAD.left + chartW} y2={y} stroke="#1e293b" strokeWidth="1" />
              <text x={PAD.left - 8} y={y + 4} textAnchor="end" fill="#64748b" fontSize="11" fontFamily="DM Sans,sans-serif">
                {fmtY(v)} €
              </text>
            </g>
          );
        })}

        {/* X-grid + labels */}
        {Array.from({ length: years + 1 }, (_, i) => i).map(yr => {
          const x = PAD.left + xScale(yr);
          return (
            <g key={yr}>
              <line x1={x} y1={PAD.top} x2={x} y2={PAD.top + chartH} stroke="#1e293b" strokeWidth="1" />
              <text x={x} y={PAD.top + chartH + 18} textAnchor="middle" fill="#64748b" fontSize="11" fontFamily="DM Sans,sans-serif">
                {yr}
              </text>
            </g>
          );
        })}

        {/* X-axis label */}
        <text x={PAD.left + chartW / 2} y={H - 4} textAnchor="middle" fill="#475569" fontSize="11" fontFamily="DM Sans,sans-serif">
          Jahr
        </text>

        {/* Hover vertical line */}
        {hoveredYear !== null && (
          <line
            x1={PAD.left + xScale(hoveredYear)} y1={PAD.top}
            x2={PAD.left + xScale(hoveredYear)} y2={PAD.top + chartH}
            stroke="#334155" strokeWidth="1.5" strokeDasharray="4,3"
          />
        )}

        {/* Lines (non-best first, best on top) */}
        {[...strategies].sort((a, b) => (a.isBest ? 1 : -1)).map(s => (
          <g key={s.id}>
            <path
              d={pathD(s)}
              fill="none"
              stroke={s.color}
              strokeWidth={s.isBest ? 2.8 : 1.6}
              strokeDasharray={s.isBest ? "none" : "5,4"}
              strokeLinejoin="round"
              strokeLinecap="round"
              style={{ transform: `translate(${PAD.left}px, ${PAD.top}px)` }}
            />
          </g>
        ))}

        {/* Dots on hover */}
        {hoveredYear !== null && strategies.map(s => {
          const v = s.yearlyValues?.[hoveredYear];
          if (v === undefined) return null;
          const cx = PAD.left + xScale(hoveredYear);
          const cy = PAD.top + yScale(v);
          return (
            <circle key={s.id} cx={cx} cy={cy} r={s.isBest ? 6 : 4}
              fill={s.color} stroke="#0f172a" strokeWidth="2" />
          );
        })}

        {/* Year-end markers for best */}
        {strategies.filter(s => s.isBest).map(s =>
          (s.yearlyValues || []).map((v, yr) => {
            const cx = PAD.left + xScale(yr);
            const cy = PAD.top + yScale(v);
            return <circle key={yr} cx={cx} cy={cy} r={3.5} fill={s.color} stroke="#0f172a" strokeWidth="1.5" />;
          })
        )}
      </svg>

      {/* Tooltip */}
      {tooltip && (
        <div style={{
          position: "absolute",
          left: Math.min(tooltip.x + 14, 0), top: Math.max(tooltip.y - 10, 0),
          background: "#0f172a", border: "1px solid #334155", borderRadius: 10,
          padding: "10px 14px", fontSize: 13, pointerEvents: "none",
          boxShadow: "0 8px 24px rgba(0,0,0,0.5)", zIndex: 10,
          transform: tooltip.x > 600 ? "translateX(-110%)" : "translateX(0)",
          minWidth: 180,
        }}>
          <div style={{ color: "#64748b", fontSize: 11, marginBottom: 8, fontWeight: 600 }}>
            JAHR {tooltip.year}
          </div>
          {[...tooltip.values].sort((a, b) => b.value - a.value).map((item, i) => (
            <div key={i} style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 5 }}>
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: item.color, flexShrink: 0, display: "inline-block" }} />
              <span style={{ flex: 1, color: item.isBest ? "#f1f5f9" : "#94a3b8", fontWeight: item.isBest ? 600 : 400 }}>
                {item.name}
              </span>
              <span style={{ fontFamily: "Space Grotesk,sans-serif", fontWeight: 700, color: item.color }}>
                {new Intl.NumberFormat("de-DE", { maximumFractionDigits: 0 }).format(Math.round(item.value))} €
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ============================================================
// MAIN APP
// ============================================================

const DEFAULT_RATES = { 1: 2.37, 2: 2.45, 3: 2.60, 4: 2.75, 5: 2.85, 6: 2.85, 10: 2.90 };

// EZB MIR-Statistik: Monatliche Ø-Zinssätze für Festgeldeinlagen privater Haushalte in Deutschland
// Quelle: EZB MFI Interest Rate Statistics (MIR), data.ecb.europa.eu
// Laufzeit-Mapping: F=bis 1J, G=1-2J, H=2J+  (Neugeschäft, Haushalte, DE)
// Diese Werte werden per EZB-API geladen; als Fallback dienen die unten stehenden Werte.
const ECB_FALLBACK_RATES = { 1: 1.85, 2: 1.95, 3: 2.10, 4: 2.20, 5: 2.25, 6: 2.25, 10: 2.30 };
const ECB_FALLBACK_DATE = "Jan 2025";

// EZB MIR-Serien für Deutschland, Haushalte, Neugeschäft, Einlagen mit Laufzeit
// MIR.M.DE.B.L22.F.R.A.2250.EUR.N = bis 1 Jahr
// MIR.M.DE.B.L22.G.R.A.2250.EUR.N = 1-2 Jahre  
// MIR.M.DE.B.L22.H.R.A.2250.EUR.N = über 2 Jahre
const ECB_SERIES = {
  "F": "MIR.M.DE.B.L22.F.R.A.2250.EUR.N",
  "G": "MIR.M.DE.B.L22.G.R.A.2250.EUR.N",
  "H": "MIR.M.DE.B.L22.H.R.A.2250.EUR.N",
};

async function fetchECBRates() {
  // CORS-Proxy nötig da ECB keine CORS-Header setzt
  const PROXY = "https://corsproxy.io/?";
  const BASE = "https://data-api.ecb.europa.eu/service/data/MIR/";
  const params = "?format=jsondata&lastNObservations=1";

  const results = {};
  const fetches = Object.entries(ECB_SERIES).map(async ([key, series]) => {
    try {
      const url = `${PROXY}${encodeURIComponent(BASE + series + params)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const obs = json?.dataSets?.[0]?.series?.["0:0:0:0:0:0:0:0:0:0:0"]?.observations;
      if (obs) {
        const vals = Object.values(obs);
        const lastVal = vals[vals.length - 1]?.[0];
        if (lastVal != null) results[key] = parseFloat(lastVal.toFixed(2));
      }
    } catch (e) {
      console.warn("ECB fetch failed for", key, e.message);
    }
  });
  await Promise.all(fetches);
  return results;
}

const fmt = (n) => new Intl.NumberFormat("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
const fmtInt = (n) => new Intl.NumberFormat("de-DE", { maximumFractionDigits: 0 }).format(Math.round(n));

// ============================================================
// ERLÄUTERUNGEN TAB
// ============================================================

function ErklaerungSection({ icon, title, children }) {
  return (
    <div style={{ marginBottom: 28 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
        <span style={{ fontSize: 22 }}>{icon}</span>
        <h3 style={{ fontFamily: "'Space Grotesk',sans-serif", fontSize: 16, fontWeight: 700, color: "#f1f5f9", margin: 0 }}>{title}</h3>
      </div>
      {children}
    </div>
  );
}

function EP({ children }) {
  return <p style={{ fontSize: 13, color: "#94a3b8", lineHeight: 1.75, marginBottom: 10 }}>{children}</p>;
}

function EH({ color, children }) {
  return <strong style={{ color: color || "#60a5fa" }}>{children}</strong>;
}

function TermCard({ term, color, children }) {
  return (
    <div style={{ background: "rgba(15,23,42,0.6)", border: `1px solid ${color}40`, borderLeft: `3px solid ${color}`, borderRadius: "0 10px 10px 0", padding: "12px 16px", marginBottom: 10 }}>
      <div style={{ fontFamily: "'Space Grotesk',sans-serif", fontSize: 14, fontWeight: 700, color, marginBottom: 5 }}>{term}</div>
      <div style={{ fontSize: 13, color: "#94a3b8", lineHeight: 1.7 }}>{children}</div>
    </div>
  );
}

function EDivider() {
  return <div style={{ borderTop: "1px solid #1e2d45", margin: "24px 0" }} />;
}

function ErklaerungTab({ years }) {
  return (
    <div className="card">
      <div className="card-title">📖 Alles was Sie wissen müssen</div>

      <ErklaerungSection icon="🏦" title="Was ist Festgeld?">
        <EP>Festgeld ist eine Sparform, bei der Sie Ihr Geld für eine <EH>fest vereinbarte Laufzeit</EH> bei einer Bank anlegen. Im Gegenzug erhalten Sie einen garantierten Zinssatz – egal was am Markt passiert.</EP>
        <EP>Das Besondere: Bei mehrjährigen Festgeldern wird der Zins meist erst <EH color="#f59e0b">am Ende der gesamten Laufzeit</EH> ausgezahlt, nicht jährlich. Das Geld ist in dieser Zeit gebunden – eine vorzeitige Kündigung ist oft nicht möglich oder mit Strafzinsen verbunden.</EP>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 12 }}>
          {[
            ["✅ Vorteile", "#22c55e", ["Garantierter Zinssatz", "Einlagensicherung bis 100.000 €", "Kein Kursrisiko", "Planungssicherheit"]],
            ["⚠️ Nachteile", "#f59e0b", ["Geld ist gebunden", "Keine Flexibilität bei Zinsanstieg", "Inflation kann Rendite aufzehren", "Keine Teilauszahlung möglich"]]
          ].map(([title, color, items]) => (
            <div key={title} style={{ background: `${color}0a`, border: `1px solid ${color}25`, borderRadius: 10, padding: "12px 14px" }}>
              <div style={{ fontSize: 13, fontWeight: 700, color, marginBottom: 8 }}>{title}</div>
              {items.map(item => <div key={item} style={{ fontSize: 12, color: "#94a3b8", marginBottom: 4 }}>• {item}</div>)}
            </div>
          ))}
        </div>
      </ErklaerungSection>

      <EDivider />

      <ErklaerungSection icon="♟️" title="Die 5 Strategien im Detail">
        <EP>Die App vergleicht fünf verschiedene Wege, Ihr Kapital über den gewählten Zeitraum anzulegen:</EP>
        <TermCard term="1J-Rollen (jährliches Rollen)" color="#60a5fa">
          Sie legen Ihr Geld immer für genau <strong>1 Jahr</strong> fest. Nach Ablauf nehmen Sie Kapital + Zinsen und legen alles erneut für 1 Jahr an.<br /><br />
          <strong style={{ color: "#60a5fa" }}>Vorteil:</strong> Maximale Flexibilität – jedes Jahr können Sie auf neue Zinssätze reagieren oder das Geld abziehen.<br />
          <strong style={{ color: "#f59e0b" }}>Nachteil:</strong> Wenn Zinsen sinken, bekommen Sie im nächsten Jahr weniger. 1J-Zinsen sind oft niedriger als Langläufer.
        </TermCard>
        <TermCard term="NJ-Rollen (z. B. 3J-Rollen)" color="#4ade80">
          Wie 1J-Rollen, nur mit einer längeren Einzellaufzeit. Beim <strong>3J-Rollen</strong> legen Sie für 3 Jahre fest, erhalten am Ende alles zurück und starten sofort neu.<br /><br />
          <strong style={{ color: "#4ade80" }}>Vorteil:</strong> Höherer Zinssatz als beim 1J-Rollen, trotzdem regelmäßige Wiederanlagemöglichkeit.<br />
          <strong style={{ color: "#f59e0b" }}>Nachteil:</strong> Geld ist jeweils für die volle Periode gebunden. Zinsänderungen können Sie erst nach Ablauf nutzen.
        </TermCard>
        <TermCard term={`${years}J-Festgeld (volle Laufzeit)`} color="#f472b6">
          Sie legen das gesamte Kapital <strong>einmalig für {years} Jahre</strong> fest. Der Zins ist für die gesamte Dauer garantiert.<br /><br />
          <strong style={{ color: "#f472b6" }}>Vorteil:</strong> Einfachheit und maximale Zinssicherheit. Ideal wenn Sie glauben, dass Zinsen künftig sinken.<br />
          <strong style={{ color: "#f59e0b" }}>Nachteil:</strong> Kein Zinseszins-Effekt (Zinsen erst am Ende). Bei steigenden Zinsen verpassen Sie bessere Konditionen.
        </TermCard>
        <TermCard term="1-2-3J Zinstreppe" color="#a78bfa">
          Kapital gleichmäßig auf drei Tranchen aufgeteilt: je ein Drittel für 1, 2 und 3 Jahre. Danach wird jede Tranche wieder für 3 Jahre angelegt.<br /><br />
          <strong style={{ color: "#a78bfa" }}>Vorteil:</strong> Jedes Jahr wird ein Drittel fällig – regelmäßiger Zugriff und Reaktionsmöglichkeit auf Zinsänderungen.<br />
          <strong style={{ color: "#f59e0b" }}>Nachteil:</strong> Etwas komplexer. Rendite liegt meist zwischen 1J- und 3J-Rollen.
        </TermCard>
        <TermCard term="2-4-6J Zinstreppe" color="#fb923c">
          Je ein Drittel für 2, 4 und 6 Jahre.<br /><br />
          <strong style={{ color: "#fb923c" }}>Vorteil:</strong> Profitiert stärker von höheren Langläufer-Zinsen, alle 2 Jahre eine Auszahlung.<br />
          <strong style={{ color: "#f59e0b" }}>Nachteil:</strong> Weniger flexibel. Geld ist teils sehr lang gebunden.
        </TermCard>
        <TermCard term="Optimum (dynamisch berechnet)" color="#4ade80">
          Die App testet <strong>alle Einzellaufzeiten und 50/50-Kombinationen</strong> und wählt die Strategie mit dem höchsten Endkapital.<br /><br />
          <strong style={{ color: "#4ade80" }}>Vorteil:</strong> Mathematisch die beste Lösung für Ihre aktuellen Eingaben.<br />
          <strong style={{ color: "#f59e0b" }}>Hinweis:</strong> Basiert auf <em>aktuellen</em> Zinssätzen – ändert sich das Zinsniveau, kann eine andere Strategie besser werden.
        </TermCard>
      </ErklaerungSection>

      <EDivider />

      <ErklaerungSection icon="📈" title="Zinseszins: Warum Rollen sich lohnt">
        <EP>Beim Festgeld-Rollen entsteht ein <EH>Zinseszins-Effekt</EH>: Nach jeder Laufzeit werden die Zinsen dem Kapital hinzugerechnet, und im nächsten Durchgang wird auf die größere Summe Zins berechnet.</EP>
        <div style={{ background: "rgba(15,23,42,0.8)", border: "1px solid #1e2d45", borderRadius: 10, padding: "14px 16px", fontFamily: "'Space Grotesk',sans-serif", fontSize: 13, lineHeight: 2, marginBottom: 10 }}>
          <div style={{ color: "#64748b", fontSize: 11, marginBottom: 6, textTransform: "uppercase", letterSpacing: 1 }}>Beispiel: 60.000 € x 3J-Rollen @ 2,60%</div>
          <div>Jahr 0–3: <EH>60.000 €</EH> x 2,60% x 3 = <EH color="#22c55e">+4.680 €</EH> → Neues Kapital: <EH>64.680 €</EH></div>
          <div>Jahr 3–6: <EH>64.680 €</EH> x 2,60% x 3 = <EH color="#22c55e">+5.045 €</EH> → Endkapital: <EH color="#22c55e">69.725 €</EH></div>
        </div>
        <EP>Ein reines 6J-Festgeld dagegen rechnet: 60.000 € x 2,85% x 6 = 10.260 € Zins → 70.260 €. Kein Zinseszins, aber höherer Zinssatz. Welche Strategie besser ist, hängt von der Zinsdifferenz ab – genau das zeigt die App.</EP>
      </ErklaerungSection>

      <EDivider />

      <ErklaerungSection icon="🧾" title="Abgeltungsteuer: Was bleibt wirklich übrig?">
        <EP>Kapitalerträge wie Festgeldzinsen werden mit der <EH>Abgeltungsteuer von 25% + 5,5% Solidaritätszuschlag</EH> belastet – zusammen <EH color="#ef4444">26,375%</EH> auf den Zinsertrag.</EP>
        <EP>Jede Person hat einen <EH>Sparerpauschbetrag von 1.000 € pro Jahr</EH> (Verheiratete: 2.000 €). Zinserträge bis zu diesem Betrag sind steuerfrei.</EP>
        <div style={{ background: "rgba(239,68,68,0.06)", border: "1px solid rgba(239,68,68,0.2)", borderRadius: 10, padding: "12px 16px", fontSize: 13, color: "#94a3b8", lineHeight: 1.7 }}>
          <strong style={{ color: "#f87171" }}>⚠️ Achtung bei mehrjährigen Festgeldern:</strong> Wenn Sie z.B. 60.000 € für 3 Jahre anlegen und am Ende 4.680 € Zinsen erhalten, werden diese <em>alle im Jahr der Auszahlung</em> versteuert – auch wenn Ihr Freibetrag in den Vorjahren ungenutzt blieb. Beim jährlichen Rollen verteilen sich die Zinsen auf mehrere Jahre und nutzen den Freibetrag optimal.
        </div>
      </ErklaerungSection>

      <EDivider />

      <ErklaerungSection icon="🔭" title="Festgeldzinsen: Was Sie für die Zukunft beachten sollten">
        <EP>Festgeldzinsen sind eng mit dem <EH>Leitzins der EZB</EH> verbunden. Steigt der Leitzins, steigen auch die Festgeldzinsen – und umgekehrt.</EP>
        {[
          ["📉", "#60a5fa", "Wenn Zinsen sinken werden…", "…lohnt sich eine lange Laufzeit heute. Sie sichern sich den aktuell höheren Zinssatz. Ein 5J- oder 6J-Festgeld schützt Sie vor künftigen Zinssenkungen."],
          ["📈", "#22c55e", "Wenn Zinsen steigen werden…", "…ist kurzes Rollen (1J oder 2J) besser. Nach jeder Laufzeit wechseln Sie zu den neuen, höheren Zinsen. Ein langes Festgeld würde Sie auf den Altzins festnageln."],
          ["➡️", "#f59e0b", "Wenn Zinsen stabil bleiben…", "…ist der Zinsunterschied zwischen kurzen und langen Laufzeiten entscheidend. Die Break-Even-Analyse zeigt genau, ab wann längere Laufzeiten lohnen."],
          ["❓", "#a78bfa", "Wenn Sie unsicher sind…", "…bietet eine Zinstreppe den besten Kompromiss: Ein Teil läuft kurz (Flexibilität), ein Teil lang (Renditesicherung). So profitieren Sie in beide Richtungen."],
        ].map(([icon, color, title, text]) => (
          <div key={title} style={{ display: "flex", gap: 12, marginBottom: 12, background: `${color}08`, border: `1px solid ${color}20`, borderRadius: 10, padding: "12px 14px" }}>
            <span style={{ fontSize: 20, lineHeight: 1.4 }}>{icon}</span>
            <div>
              <div style={{ fontSize: 13, fontWeight: 700, color, marginBottom: 4 }}>{title}</div>
              <div style={{ fontSize: 13, color: "#94a3b8", lineHeight: 1.65 }}>{text}</div>
            </div>
          </div>
        ))}
      </ErklaerungSection>

      <EDivider />

      <ErklaerungSection icon="🛡️" title="Einlagensicherung: Wie sicher ist Festgeld?">
        <EP>In Deutschland und der EU sind Bankeinlagen bis zu <EH color="#22c55e">100.000 € pro Person und Bank</EH> gesetzlich geschützt. Im Falle einer Bankeninsolvenz erhalten Sie diesen Betrag zurück.</EP>
        <div style={{ background: "rgba(34,197,94,0.06)", border: "1px solid rgba(34,197,94,0.2)", borderRadius: 10, padding: "12px 16px", fontSize: 13, color: "#94a3b8", lineHeight: 1.7 }}>
          <strong style={{ color: "#22c55e" }}>💡 Tipp bei Beträgen über 100.000 €:</strong> Verteilen Sie Ihr Festgeld auf mehrere Banken. Bei 200.000 € z.B. je 100.000 € auf zwei Banken – so ist alles vollständig geschützt.
        </div>
      </ErklaerungSection>

      <EDivider />

      <ErklaerungSection icon="📚" title="Kurzglossar der wichtigsten Begriffe">
        {[
          ["Zinssatz p.a.", "'Per annum' = lat. pro Jahr. Ein Satz von 2,60% p.a. bedeutet: 2,60% Ihres Kapitals werden jährlich als Zins berechnet."],
          ["Laufzeit", "Der Zeitraum der Festanlage. Während der Laufzeit kommen Sie in der Regel nicht an Ihr Geld."],
          ["Endkapital", "Startkapital plus alle Zinserträge nach Steuern am Ende der Anlagedauer."],
          ["Rendite", "Gesamtrendite in Prozent: (Endkapital - Startkapital) / Startkapital x 100."],
          ["Zinseszins", "Zinsen auf bereits erhaltene Zinsen. Entsteht beim Rollen, weil Zinsen nach jeder Periode dem Kapital hinzugerechnet werden."],
          ["Zinstreppe", "Kapital wird auf mehrere Festgelder mit verschiedenen Laufzeiten aufgeteilt, sodass regelmäßig Teile fällig werden."],
          ["Break-Even", "Der Punkt, ab dem eine längere Laufzeit gegenüber einer kürzeren lohnt."],
          ["Sparerpauschbetrag", "1.000 € pro Jahr steuerfrei (2.000 € für Verheiratete)."],
          ["Abgeltungsteuer", "26,375% Pauschalsteuer auf Kapitalerträge in Deutschland."],
          ["Einlagensicherung", "Gesetzlicher Schutz bis 100.000 € pro Person und Bank in der EU."],
        ].map(([term, def]) => (
          <div key={term} style={{ display: "flex", gap: 12, padding: "10px 0", borderBottom: "1px solid #1e293b" }}>
            <div style={{ minWidth: 160, fontSize: 13, fontWeight: 600, color: "#818cf8", flexShrink: 0 }}>{term}</div>
            <div style={{ fontSize: 13, color: "#94a3b8", lineHeight: 1.6 }}>{def}</div>
          </div>
        ))}
      </ErklaerungSection>

      <div style={{ background: "rgba(99,102,241,0.06)", border: "1px solid rgba(99,102,241,0.2)", borderRadius: 12, padding: "14px 18px", fontSize: 12, color: "#64748b", lineHeight: 1.7, marginTop: 8 }}>
        <strong style={{ color: "#94a3b8" }}>Hinweis:</strong> Diese App dient zur Information und Orientierung. Sie ersetzt keine individuelle Finanz- oder Steuerberatung. Zinssätze und Regelungen können sich ändern.
      </div>
    </div>
  );
}


export default function FestgeldOptimizer() {
  const [capital, setCapital] = useState(60000);
  const [years, setYears] = useState(6);
  const [rates, setRates] = useState({ ...DEFAULT_RATES });
  const [taxFree, setTaxFree] = useState(1000);
  const [taxFreeMode, setTaxFreeMode] = useState("available");
  const [inflation, setInflation] = useState(0);
  const [results, setResults] = useState(null);
  const [loading, setLoading] = useState(false);
  const [warnings, setWarnings] = useState([]);
  const [ecbStatus, setEcbStatus] = useState(null); // null | "loading" | "ok" | "error"
  const [activeTab, setActiveTab] = useState("results");
  const [customTranches, setCustomTranches] = useState([
    { id: 1, label: "Tranche A", amount: "", sequence: [""] },
    { id: 2, label: "Tranche B", amount: "", sequence: [""] },
    { id: 3, label: "Tranche C", amount: "", sequence: [""] },
  ]);
  const [customResult, setCustomResult] = useState(null);

  const startDate = new Date();

  // Load localStorage
  useEffect(() => {
    try {
      const saved = localStorage.getItem("festgeld_v2");
      if (saved) {
        const d = JSON.parse(saved);
        if (d.capital) setCapital(d.capital);
        if (d.years) setYears(d.years);
        if (d.rates) setRates(d.rates);
        if (d.taxFree !== undefined) setTaxFree(d.taxFree);
        if (d.inflation !== undefined) setInflation(d.inflation);
      }
    } catch {}
  }, []);

  const saveToStorage = useCallback(() => {
    try {
      localStorage.setItem("festgeld_v2", JSON.stringify({ capital, years, rates, taxFree, inflation }));
    } catch {}
  }, [capital, years, rates, taxFree, inflation]);

  const validate = useCallback(() => {
    const w = [];
    if (rates[2] < rates[1]) w.push("⚠️ Zins 2J ist niedriger als 1J – ungewöhnlich, bitte prüfen.");
    if (rates[3] < rates[2]) w.push("⚠️ Zins 3J ist niedriger als 2J – ungewöhnlich.");
    if (capital < 500) w.push("⚠️ Sehr geringe Anlagesumme – Mindestanlage bei Banken beachten.");
    if (capital > 100000) w.push("ℹ️ Über 100.000 € – Einlagensicherung je Bank beachten!");
    setWarnings(w);
  }, [rates, capital]);

  const calculate = useCallback(() => {
    validate();
    setLoading(true);
    setTimeout(() => {
      const ratesDecimal = {};
      for (const k in rates) ratesDecimal[k] = (rates[k] || 0) / 100;
      const tf = taxFreeMode === "exhausted" ? 0 : (taxFree || 0);
      const res = runAllStrategies(capital, ratesDecimal, years, tf, inflation / 100);
      setResults(res);
      setLoading(false);
      saveToStorage();
      setActiveTab("results");
    }, 400);
  }, [capital, years, rates, taxFree, taxFreeMode, inflation, validate, saveToStorage]);

  const fillExample = () => {
    setCapital(60000); setYears(6); setRates({ ...DEFAULT_RATES });
    setTaxFree(1000); setInflation(0); setTaxFreeMode("available");
    setResults(null);
  };

  const updateRates = async () => {
    setEcbStatus("loading");
    try {
      const ecb = await fetchECBRates();
      // EZB liefert nur 3 Laufzeitbänder: F (≤1J), G (1-2J), H (>2J)
      // Wir interpolieren daraus 6 Stufen
      const r1 = ecb["F"] ?? ECB_FALLBACK_RATES[1];
      const r2 = ecb["G"] ?? ECB_FALLBACK_RATES[2];
      const r3plus = ecb["H"] ?? ECB_FALLBACK_RATES[3];
      if (!ecb["F"] && !ecb["G"] && !ecb["H"]) throw new Error("Keine Daten");
      const newRates = {
        1: r1,
        2: r2,
        3: parseFloat((r3plus).toFixed(2)),
        4: parseFloat((r3plus + 0.05).toFixed(2)),
        5: parseFloat((r3plus + 0.10).toFixed(2)),
        6: parseFloat((r3plus + 0.10).toFixed(2)),
        10: parseFloat((r3plus + 0.15).toFixed(2)),
      };
      setRates(newRates);
      setResults(null);
      setEcbStatus("ok");
    } catch (e) {
      // Fallback: EZB-Werte aus Fallback
      setRates({ ...ECB_FALLBACK_RATES });
      setResults(null);
      setEcbStatus("error");
    }
  };

  const exportCSV = () => {
    if (!results) return;
    const deDecimal = (n) => String(n).replace(".", ",");
    const rows = [
      ["Strategie", "Endkapital (€)", "Gewinn (€)", "Rendite (%)"],
      ...results.strategies
        .sort((a, b) => b.endValue - a.endValue)
        .map(s => [s.name, Math.round(s.endValue), Math.round(s.profit), deDecimal(s.returnPct.toFixed(2))])
    ];
    const csv = "\uFEFF" + rows.map(r => r.join(";")).join("\r\n");
    const uri = "data:text/csv;charset=utf-8," + encodeURIComponent(csv);
    const a = document.createElement("a");
    a.href = uri;
    a.download = "festgeld-optimierung.csv";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const getNextPayoutDate = (rollYears) => {
    const d = new Date(startDate);
    d.setFullYear(d.getFullYear() + rollYears);
    return d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
  };

  const bestRollYears = results?.best?.rollYears || 3;

  // ---- STYLES ----
  const css = `
    @import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@300;400;500;600;700&family=Space+Grotesk:wght@400;500;600;700&display=swap');
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html { overflow-y: scroll; }
    body { background: #060d1f; }
    :root {
      --bg: #060d1f; --surface: #0f172a; --surface2: #1e293b;
      --border: #1e2d45; --accent: #3b82f6; --accent2: #818cf8;
      --green: #22c55e; --red: #ef4444; --gold: #f59e0b;
      --text: #f1f5f9; --muted: #64748b; --subtext: #94a3b8;
    }
    .app { background: var(--bg); min-height: 100vh; min-width: 360px; color: var(--text); font-family: 'DM Sans', sans-serif; padding: 0; }
    .header { background: linear-gradient(135deg, #0f1729 0%, #0a1020 100%); border-bottom: 1px solid var(--border); padding: 20px 24px; position: sticky; top: 0; z-index: 50; min-width: 360px; }
    .header-inner { max-width: 1000px; width: min(1000px, calc(100vw - 32px)); margin: 0 auto; display: flex; align-items: center; justify-content: space-between; }
    .logo { display: flex; align-items: center; gap: 10px; }
    .logo-icon { width: 36px; height: 36px; background: linear-gradient(135deg, #3b82f6, #818cf8); border-radius: 10px; display: flex; align-items: center; justify-content: center; font-size: 18px; }
    .logo-text { font-family: 'Space Grotesk', sans-serif; font-size: 18px; font-weight: 700; letter-spacing: -0.5px; }
    .logo-sub { font-size: 11px; color: var(--muted); }
    .container { max-width: 1000px; width: min(1000px, calc(100vw - 32px)); margin: 0 auto; padding: 20px 16px 60px; }
    .card { background: var(--surface); border: 1px solid var(--border); border-radius: 16px; padding: 24px; margin-bottom: 16px; }
    .card-title { font-family: 'Space Grotesk', sans-serif; font-size: 13px; font-weight: 600; text-transform: uppercase; letter-spacing: 1px; color: var(--muted); margin-bottom: 16px; }
    .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    .grid-3 { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 10px; }
    @media (max-width: 600px) { .grid-2 { grid-template-columns: 1fr; } .grid-3 { grid-template-columns: 1fr; } }
    label { font-size: 12px; color: var(--subtext); display: block; margin-bottom: 5px; font-weight: 500; }
    .input { background: var(--surface2); border: 1px solid var(--border); border-radius: 10px; color: var(--text); padding: 10px 14px; font-size: 15px; width: 100%; font-family: 'DM Sans', sans-serif; transition: border-color 0.2s; outline: none; }
    .input:focus { border-color: var(--accent); }
    .input-group { position: relative; }
    .input-suffix { position: absolute; right: 12px; top: 50%; transform: translateY(-50%); color: var(--muted); font-size: 14px; pointer-events: none; }
    .rate-table { width: 100%; border-collapse: collapse; }
    .rate-table th { text-align: left; font-size: 11px; color: var(--muted); padding: 0 0 8px 0; font-weight: 500; text-transform: uppercase; letter-spacing: 0.5px; }
    .rate-table td { padding: 4px 8px 4px 0; vertical-align: middle; }
    .rate-badge { background: var(--surface2); border: 1px solid var(--border); border-radius: 8px; padding: 4px 10px; font-size: 13px; font-weight: 600; color: var(--accent2); width: 70px; display: inline-block; text-align: center; }
    .rate-input { background: var(--surface2); border: 1px solid var(--border); border-radius: 8px; color: var(--text); padding: 6px 10px; font-size: 14px; width: 80px; text-align: center; outline: none; font-family: 'DM Sans', sans-serif; }
    .rate-input:focus { border-color: var(--accent); }
    .btn { border: none; border-radius: 12px; padding: 12px 24px; font-size: 14px; font-weight: 600; cursor: pointer; font-family: 'DM Sans', sans-serif; transition: all 0.2s; display: inline-flex; align-items: center; gap: 8px; }
    .btn-primary { background: linear-gradient(135deg, #3b82f6, #6366f1); color: white; }
    .btn-primary:hover { transform: translateY(-1px); box-shadow: 0 8px 24px rgba(59,130,246,0.3); }
    .btn-secondary { background: var(--surface2); color: var(--subtext); border: 1px solid var(--border); }
    .btn-secondary:hover { border-color: var(--accent); color: var(--text); }
    .btn-green { background: linear-gradient(135deg, #16a34a, #22c55e); color: white; }
    .btn-row { display: flex; gap: 10px; flex-wrap: wrap; }
    .warning { background: rgba(251,191,36,0.08); border: 1px solid rgba(251,191,36,0.25); border-radius: 10px; padding: 10px 14px; font-size: 13px; color: #fbbf24; margin-bottom: 10px; }
    .best-card { background: linear-gradient(135deg, rgba(34,197,94,0.1), rgba(59,130,246,0.08)); border: 2px solid rgba(34,197,94,0.35); border-radius: 16px; padding: 20px 24px; margin-bottom: 16px; }
    .best-label { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; color: var(--green); margin-bottom: 4px; }
    .best-name { font-family: 'Space Grotesk', sans-serif; font-size: 24px; font-weight: 700; color: var(--text); margin-bottom: 8px; }
    .best-value { font-size: 38px; font-weight: 700; font-family: 'Space Grotesk', sans-serif; color: var(--green); line-height: 1; }
    .best-profit { font-size: 16px; color: var(--green); font-weight: 500; margin-top: 6px; }
    .results-table { width: 100%; border-collapse: collapse; }
    .results-table th { font-size: 11px; text-transform: uppercase; letter-spacing: 0.5px; color: var(--muted); padding: 8px 12px; text-align: left; border-bottom: 1px solid var(--border); }
    .results-table td { padding: 12px 12px; border-bottom: 1px solid rgba(30,41,59,0.5); font-size: 14px; vertical-align: middle; }
    .results-table tr:last-child td { border-bottom: none; }
    .results-table tr.is-best td { background: rgba(34,197,94,0.05); }
    .dot { width: 10px; height: 10px; border-radius: 50%; display: inline-block; flex-shrink: 0; }
    .profit-pos { color: var(--green); font-weight: 600; }
    .profit-neg { color: var(--red); }
    .badge-best { background: rgba(34,197,94,0.15); color: var(--green); border: 1px solid rgba(34,197,94,0.3); border-radius: 6px; padding: 2px 8px; font-size: 11px; font-weight: 700; }
    .tab-row { display: flex; gap: 4px; margin-bottom: 20px; border-bottom: 1px solid var(--border); padding-bottom: 0; }
    .tab { padding: 10px 18px; font-size: 13px; font-weight: 500; color: var(--muted); cursor: pointer; border-bottom: 2px solid transparent; transition: all 0.2s; margin-bottom: -1px; border-radius: 0; background: none; border-top: none; border-left: none; border-right: none; font-family: 'DM Sans', sans-serif; }
    .tab.active { color: var(--text); border-bottom-color: var(--accent); }
    .info-box { background: rgba(99,102,241,0.08); border: 1px solid rgba(99,102,241,0.2); border-radius: 12px; padding: 14px 18px; font-size: 13px; color: var(--subtext); line-height: 1.6; }
    .info-box strong { color: var(--text); }
    .alloc-item { display: flex; align-items: center; gap: 12px; padding: 12px 0; border-bottom: 1px solid var(--border); }
    .alloc-item:last-child { border-bottom: none; }
    .alloc-amount { font-family: 'Space Grotesk', sans-serif; font-size: 18px; font-weight: 700; color: var(--text); }
    .alloc-detail { font-size: 13px; color: var(--subtext); }
    .alloc-date { font-size: 12px; color: var(--green); font-weight: 500; }
    .progress-bar { width: 100%; height: 4px; background: var(--surface2); border-radius: 2px; overflow: hidden; margin: 8px 0; }
    .progress-fill { height: 100%; border-radius: 2px; transition: width 0.3s; }
    .slider { width: 100%; -webkit-appearance: none; appearance: none; height: 4px; border-radius: 2px; background: var(--surface2); outline: none; }
    .slider::-webkit-slider-thumb { -webkit-appearance: none; width: 18px; height: 18px; border-radius: 50%; background: var(--accent); cursor: pointer; border: 2px solid var(--surface); }
    .scenario-btn { padding: 6px 12px; border-radius: 8px; font-size: 12px; background: var(--surface2); border: 1px solid var(--border); color: var(--subtext); cursor: pointer; font-family: 'DM Sans', sans-serif; transition: all 0.15s; }
    .scenario-btn:hover { border-color: var(--accent); color: var(--text); }
    .loading-overlay { position: fixed; inset: 0; background: rgba(6,13,31,0.85); display: flex; flex-direction: column; align-items: center; justify-content: center; z-index: 100; gap: 16px; }
    .spinner { width: 48px; height: 48px; border: 3px solid var(--border); border-top-color: var(--accent); border-radius: 50%; animation: spin 0.8s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .fade-in { animation: fadeIn 0.4s ease; }
    @keyframes fadeIn { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
    .chip { display: inline-flex; align-items: center; gap: 4px; padding: 3px 10px; border-radius: 20px; font-size: 11px; font-weight: 600; }
    .chip-green { background: rgba(34,197,94,0.12); color: var(--green); }
    .chip-blue { background: rgba(59,130,246,0.12); color: #60a5fa; }
    .toggle { display: flex; border: 1px solid var(--border); border-radius: 10px; overflow: hidden; }
    .toggle-opt { padding: 8px 14px; font-size: 12px; font-weight: 500; cursor: pointer; color: var(--muted); border: none; background: none; font-family: 'DM Sans', sans-serif; transition: all 0.15s; }
    .toggle-opt.active { background: var(--accent); color: white; }
    .range-row { display: flex; align-items: center; gap: 12px; }
    .range-val { font-family: 'Space Grotesk', sans-serif; font-size: 18px; font-weight: 700; min-width: 40px; color: var(--text); }
  `;

  return (
    <>
      <style>{css}</style>
      <div className="app">
        {loading && (
          <div className="loading-overlay">
            <div className="spinner" />
            <div style={{ color: "#94a3b8", fontSize: 14 }}>Berechne Strategien…</div>
          </div>
        )}

        <div className="header">
          <div className="header-inner">
            <div className="logo">
              <div className="logo-icon">💰</div>
              <div>
                <div className="logo-text">FestgeldOptimizer</div>
                <div className="logo-sub">Beste Strategie in Sekunden</div>
              </div>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button className="btn btn-secondary" style={{ padding: "8px 14px", fontSize: 12 }} onClick={exportCSV} disabled={!results}>📊 CSV</button>
            </div>
          </div>
        </div>

        <div className="container">
          {/* ---- EINGABE ---- */}
          <div className="card">
            <div className="card-title">📝 Ihre Anlage</div>
            <div className="grid-2" style={{ marginBottom: 16 }}>
              <div>
                <label>Anlagesumme</label>
                <div className="input-group">
                  <input className="input" style={{ paddingRight: 30 }} type="number" min="500" max="1000000" value={capital}
                    onChange={e => setCapital(Number(e.target.value))} />
                  <span className="input-suffix">€</span>
                </div>
              </div>
              <div>
                <label>Anlagedauer: <strong style={{ color: "#f1f5f9" }}>{years} Jahre</strong></label>
                <div className="range-row">
                  <input type="range" className="slider" min={3} max={15} value={years}
                    onChange={e => { setYears(Number(e.target.value)); }} style={{ flex: 1 }} />
                  <span className="range-val">{years}J</span>
                </div>
              </div>
            </div>

            <div className="grid-2" style={{ marginBottom: 16 }}>
              <div>
                <label>Steuerfreibetrag</label>
                <div className="toggle" style={{ marginBottom: 8 }}>
                  <button className={`toggle-opt ${taxFreeMode === "available" ? "active" : ""}`} onClick={() => setTaxFreeMode("available")}>Verfügbar</button>
                  <button className={`toggle-opt ${taxFreeMode === "exhausted" ? "active" : ""}`} onClick={() => setTaxFreeMode("exhausted")}>Ausgeschöpft</button>
                </div>
                {taxFreeMode === "available" && (
                  <div className="input-group">
                    <input className="input" style={{ paddingRight: 30 }} type="number" min={0} max={1000} value={taxFree}
                      onChange={e => setTaxFree(Number(e.target.value))} />
                    <span className="input-suffix">€</span>
                  </div>
                )}
              </div>
              <div>
                <label>Inflation p.a.: <strong style={{ color: "#f1f5f9" }}>{inflation}%</strong></label>
                <div className="range-row">
                  <input type="range" className="slider" min={0} max={5} step={0.1} value={inflation}
                    onChange={e => { setInflation(Number(e.target.value)); }} style={{ flex: 1 }} />
                  <span className="range-val" style={{ fontSize: 14 }}>{inflation}%</span>
                </div>
                <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>Realer Ertrag nach Kaufkraftverlust</div>
              </div>
            </div>

            {/* Zinstabelle */}
            <div>
              <label style={{ marginBottom: 10, display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                <span>Zinssätze (p.a.)</span>
                <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}>
                  <button className="scenario-btn" onClick={updateRates} disabled={ecbStatus === "loading"}
                    style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    {ecbStatus === "loading" ? "⏳ Lädt…" : "🏦 Ø Marktdurchschnitt laden (EZB)"}
                  </button>
                  {ecbStatus === "ok" && (
                    <span style={{ fontSize: 11, color: "#22c55e" }}>✅ EZB-Daten geladen · <a href="https://data.ecb.europa.eu/data/datasets/MIR" target="_blank" rel="noopener" style={{ color: "#60a5fa" }}>Quelle: EZB MIR</a></span>
                  )}
                  {ecbStatus === "error" && (
                    <span style={{ fontSize: 11, color: "#f59e0b" }}>⚠️ EZB nicht erreichbar – Fallback-Werte geladen · <a href="https://data.ecb.europa.eu" target="_blank" rel="noopener" style={{ color: "#60a5fa" }}>EZB-Portal</a></span>
                  )}
                  {ecbStatus === null && (
                    <span style={{ fontSize: 10, color: "var(--muted)" }}>Monatliche Ø-Zinsen dt. Banken laut EZB-Statistik (MIR)</span>
                  )}
                </div>
              </label>
              <table className="rate-table">
                <thead><tr>
                  <th>Laufzeit</th><th>Zins p.a.</th>
                  <th style={{ paddingLeft: 16 }}>Laufzeit</th><th>Zins p.a.</th>
                </tr></thead>
                <tbody>
                  {[[1, 4], [2, 5], [3, 6]].map(([a, b]) => (
                    <tr key={a}>
                      <td><span style={{ color: "var(--subtext)", fontSize: 13 }}>{a} Jahr{a > 1 ? "e" : ""}</span></td>
                      <td>
                        <div className="input-group" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                          <input className="rate-input" type="number" step="0.01" min="0" max="10"
                            value={rates[a] ?? ""} onChange={e => { setRates(r => ({ ...r, [a]: parseFloat(e.target.value) || 0 })); }} />
                          <span style={{ color: "var(--muted)", fontSize: 13 }}>%</span>
                        </div>
                      </td>
                      <td style={{ paddingLeft: 16 }}><span style={{ color: "var(--subtext)", fontSize: 13 }}>{b} Jahre</span></td>
                      <td>
                        <div className="input-group" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                          <input className="rate-input" type="number" step="0.01" min="0" max="10"
                            value={rates[b] ?? ""} onChange={e => { setRates(r => ({ ...r, [b]: parseFloat(e.target.value) || 0 })); }} />
                          <span style={{ color: "var(--muted)", fontSize: 13 }}>%</span>
                        </div>
                      </td>
                    </tr>
                  ))}
                  <tr>
                    <td><span style={{ color: "var(--subtext)", fontSize: 13 }}>10 Jahre</span></td>
                    <td>
                      <div className="input-group" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                        <input className="rate-input" type="number" step="0.01" min="0" max="10"
                          value={rates[10] ?? ""} onChange={e => { setRates(r => ({ ...r, 10: parseFloat(e.target.value) || 0 })); }} />
                        <span style={{ color: "var(--muted)", fontSize: 13 }}>%</span>
                      </div>
                    </td>
                    <td style={{ paddingLeft: 16 }} colSpan={2}>
                      <span style={{ fontSize: 11, color: "var(--muted)" }}>Nur relevant wenn Anlagedauer ≥ 10 Jahre</span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div style={{ marginTop: 12, display: "flex", gap: 8, flexWrap: "wrap" }}>
              <span style={{ fontSize: 12, color: "var(--muted)" }}>Szenarien:</span>
              {[["Zinsen -0,5%", -0.5], ["Zinsen +0,5%", 0.5], ["Basiszins", 0]].map(([label, delta]) => (
                <button key={label} className="scenario-btn" onClick={() => {
                  if (delta === 0) { setRates({ ...DEFAULT_RATES }); }
                  else { setRates(r => { const n = {}; for (const k in r) n[k] = Math.max(0, (r[k] || 0) + delta); return n; }); }
                  setResults(null);
                }}>{label}</button>
              ))}
            </div>

            {warnings.map((w, i) => <div key={i} className="warning" style={{ marginTop: 10 }}>{w}</div>)}

            <div className="btn-row" style={{ marginTop: 20 }}>
              <button className="btn btn-primary" onClick={calculate} style={{ flex: 1, justifyContent: "center", minWidth: 160 }}>
                🔍 Jetzt berechnen
              </button>
              <button className="btn btn-secondary" onClick={fillExample}>📋 Beispiel</button>
            </div>
          </div>

          {/* ---- ERGEBNISSE ---- */}
          {results && (
            <div className="fade-in">
              {/* Best Card */}
              <div className="best-card">
                <div className="best-label">🏆 Beste Strategie</div>
                <div className="best-name">{results.best.name}</div>
                <div style={{ display: "flex", gap: 24, flexWrap: "wrap", alignItems: "flex-end" }}>
                  <div>
                    <div className="best-value">{fmtInt(results.best.endValue)} €</div>
                    <div className="best-profit">+{fmtInt(results.best.profit)} € Gewinn · {results.best.returnPct.toFixed(2)}% Rendite</div>
                  </div>
                  {inflation > 0 && (
                    <div style={{ paddingBottom: 4 }}>
                      <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 2 }}>Real (nach Inflation)</div>
                      <div style={{ fontSize: 20, fontWeight: 700, color: results.best.realProfit >= 0 ? "#22c55e" : "#ef4444" }}>
                        {fmtInt(results.best.realEndValue)} €
                      </div>
                    </div>
                  )}
                </div>
                <div style={{ marginTop: 14, fontSize: 13, color: "var(--subtext)", lineHeight: 1.6 }}>
                  💡 Empfehlung: Bei diesen Zinsen ist <strong style={{ color: "var(--text)" }}>{results.best.name}</strong> optimal.
                  {results.best.rollYears && ` Nächste Auszahlung ca. ${getNextPayoutDate(results.best.rollYears)}.`}
                  {" "}Vorteil gegenüber 1J-Rollen: <strong style={{ color: "var(--green)" }}>+{fmtInt(results.best.endValue - results.strategies[0].endValue)} €</strong>
                </div>
              </div>

              {/* Tabs */}
              <div className="tab-row">
                {[["results", "📊 Vergleich"], ["chart", "📈 Grafik"], ["alloc", "🗂️ Stückelung"], ["breakeven", "⚖️ Break-Evens"], ["custom", "🔧 Eigene Stückelung"], ["erklaerung", "📖 Erläuterungen"]].map(([id, label]) => (
                  <button key={id} className={`tab ${activeTab === id ? "active" : ""}`} onClick={() => setActiveTab(id)}>{label}</button>
                ))}
              </div>

              {/* Tab: Vergleich */}
              {activeTab === "results" && (
                <div className="card" style={{ padding: "0 0 4px 0", overflow: "hidden" }}>
                  <table className="results-table">
                    <thead><tr>
                      <th style={{ paddingLeft: 20 }}>Strategie</th>
                      <th>Endkapital</th>
                      <th>Gewinn</th>
                      <th>Rendite</th>
                      <th style={{ paddingRight: 20 }}>vs. Optimum</th>
                    </tr></thead>
                    <tbody>
                      {[...results.strategies].sort((a, b) => b.endValue - a.endValue).map((s, i) => (
                        <tr key={s.id} className={s.isBest ? "is-best" : ""}>
                          <td style={{ paddingLeft: 20 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                              <span className="dot" style={{ background: s.color }} />
                              <span>{i === 0 ? "🏆 " : ""}{s.name}</span>
                              {s.isBest && <span className="badge-best">BEST</span>}
                            </div>
                          </td>
                          <td style={{ fontFamily: "'Space Grotesk',sans-serif", fontWeight: 600 }}>
                            {fmtInt(s.endValue)} €
                          </td>
                          <td className="profit-pos">+{fmtInt(s.profit)} €</td>
                          <td><span className="chip chip-blue">{s.returnPct.toFixed(2)}%</span></td>
                          <td style={{ paddingRight: 20 }}>
                            {s.isBest ? <span className="chip chip-green">Optimum</span> : (
                              <span className="profit-neg">-{fmtInt(results.best.endValue - s.endValue)} €</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {activeTab === "chart" && (
                <div className="card">
                  <div className="card-title">Vermögensentwicklung</div>
                  <LineChart strategies={results.strategies} years={years} capital={capital} />
                </div>
              )}

              {/* Tab: Stückelung */}
              {activeTab === "alloc" && (
                <div className="card">
                  <div className="card-title">Optimale Stückelung – {results.best.name}</div>
                  {results.best.rollYears ? (
                    <>
                      {Array.from({ length: Math.floor(years / results.best.rollYears) }).map((_, i) => {
                        const startYear = i * results.best.rollYears;
                        const endYear = startYear + results.best.rollYears;
                        const rate = (rates[results.best.rollYears] || rates[6]);
                        const d = new Date(startDate);
                        d.setFullYear(d.getFullYear() + endYear);
                        return (
                          <div key={i} className="alloc-item">
                            <div style={{ background: "rgba(59,130,246,0.12)", border: "1px solid rgba(59,130,246,0.2)", borderRadius: 10, padding: "8px 14px", textAlign: "center", minWidth: 52 }}>
                              <div style={{ fontSize: 20 }}>🏦</div>
                              <div style={{ fontSize: 11, color: "var(--muted)" }}>#{i + 1}</div>
                            </div>
                            <div style={{ flex: 1 }}>
                              <div className="alloc-amount">{fmtInt(capital)} €</div>
                              <div className="alloc-detail">{results.best.rollYears} Jahre @ {rate}% p.a. | Jahr {startYear} → {endYear}</div>
                              <div className="alloc-date">Fällig: {d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" })}</div>
                            </div>
                            <div style={{ textAlign: "right" }}>
                              <div style={{ fontSize: 13, color: "var(--green)", fontWeight: 600 }}>
                                +{fmtInt(capital * (rate / 100) * results.best.rollYears)} € Zins
                              </div>
                            </div>
                          </div>
                        );
                      })}
                      <div className="info-box" style={{ marginTop: 12 }}>
                        💡 <strong>So geht's:</strong> Legen Sie {fmtInt(capital)} € auf {results.best.rollYears} Jahre fest. Nach Ablauf legen Sie alles (Kapital + Zins) wieder für {results.best.rollYears} Jahre an. Das wiederholen Sie {Math.floor(years / results.best.rollYears)} mal.
                      </div>
                    </>
                  ) : (
                    <div className="info-box">Diese Strategie teilt Ihr Kapital auf mehrere Laufzeiten auf. Bitte sprechen Sie mit Ihrer Bank über die genaue Umsetzung.</div>
                  )}
                </div>
              )}

              {/* Tab: Break-Evens */}
              {activeTab === "breakeven" && (
                <div className="card">
                  <div className="card-title">⚖️ Lohnt sich eine längere Laufzeit?</div>

                  {/* Legende */}
                  <div style={{ display: "flex", gap: 16, marginBottom: 20, flexWrap: "wrap" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, background: "rgba(34,197,94,0.08)", border: "1px solid rgba(34,197,94,0.2)", borderRadius: 8, padding: "6px 12px" }}>
                      <span style={{ fontSize: 18, color: "#22c55e", fontWeight: 900, lineHeight: 1 }}>▲</span>
                      <span style={{ fontSize: 12, color: "#94a3b8" }}>Längere Laufzeit ist <strong style={{ color: "#22c55e" }}>besser</strong> – grüner Balken zeigt Vorteil</span>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, background: "rgba(59,130,246,0.08)", border: "1px solid rgba(59,130,246,0.2)", borderRadius: 8, padding: "6px 12px" }}>
                      <span style={{ fontSize: 18, color: "#fb923c", fontWeight: 900, lineHeight: 1 }}>▼</span>
                      <span style={{ fontSize: 12, color: "#94a3b8" }}>Kürzere Laufzeit ist <strong style={{ color: "#60a5fa" }}>besser</strong> – blauer Balken zeigt Vorteil</span>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, background: "rgba(30,41,59,0.5)", border: "1px solid #1e2d45", borderRadius: 8, padding: "6px 12px" }}>
                      <div style={{ width: 60, height: 6, borderRadius: 3, background: "linear-gradient(to right, #334155, #22c55e)" }} />
                      <span style={{ fontSize: 12, color: "#94a3b8" }}>Balkenbreite = Stärke des Vorteils</span>
                    </div>
                  </div>

                  {results.breakEvens.map((be, i) => {
                    const isLongerBetter = be.advantage >= 0;
                    const pct = Math.min(100, Math.abs(be.advantage) * 8000);
                    const longerRate = (be.rateLong * 100).toFixed(2);
                    const shorterRate = (be.rateShorter * 100).toFixed(2);
                    const advantageBps = Math.abs(be.advantage * 100).toFixed(3);

                    // Individuelle Handlungsempfehlung
                    let empfehlung = "";
                    let empfehlungColor = "";
                    if (isLongerBetter) {
                      if (be.advantage * 100 < 0.05) {
                        empfehlung = `Der Vorteil von ${be.dur}J gegenüber ${be.shorter}J ist mit ${advantageBps}% sehr gering. Bei Zinsschwankungen oder unvorhergesehenem Kapitalbedarf kann die kürzere Laufzeit die sicherere Wahl sein – der Renditeverzicht ist minimal.`;
                        empfehlungColor = "#f59e0b";
                      } else if (be.advantage * 100 < 0.3) {
                        empfehlung = `${be.dur}J lohnt sich bei diesen Zinsen – Sie erzielen ${advantageBps}% mehr als mit ${be.shorter}J-Rollen. Sinnvoll, wenn Sie das Geld sicher ${be.dur} Jahre nicht benötigen.`;
                        empfehlungColor = "#22c55e";
                      } else {
                        empfehlung = `Klarer Vorteil für ${be.dur}J: Mit ${advantageBps}% mehr Rendite als ${be.shorter}J-Rollen lohnt sich die längere Bindung deutlich. Empfehlung: ${be.dur}J wählen, sofern keine vorzeitige Verfügbarkeit nötig ist.`;
                        empfehlungColor = "#22c55e";
                      }
                    } else {
                      if (Math.abs(be.advantage) * 100 < 0.05) {
                        empfehlung = `${be.shorter}J-Rollen ist minimal besser, der Unterschied ist aber vernachlässigbar (${advantageBps}%). Beide Laufzeiten sind praktisch gleichwertig – wählen Sie nach Ihrer Liquiditätspräferenz.`;
                        empfehlungColor = "#60a5fa";
                      } else {
                        empfehlung = `${be.shorter}J-Rollen schlägt ${be.dur}J-Festgeld um ${advantageBps}%. Das liegt daran, dass der Zinsunterschied zwischen ${be.dur}J (${longerRate}%) und ${be.shorter}J (${shorterRate}%) zu klein ist, um die fehlende Wiederanlage-Flexibilität auszugleichen. Empfehlung: lieber ${be.shorter}J rollen und nach Ablauf neu entscheiden.`;
                        empfehlungColor = "#60a5fa";
                      }
                    }

                    return (
                      <div key={i} style={{
                        background: isLongerBetter ? "rgba(34,197,94,0.04)" : "rgba(59,130,246,0.04)",
                        border: `1px solid ${isLongerBetter ? "rgba(34,197,94,0.15)" : "rgba(59,130,246,0.15)"}`,
                        borderRadius: 12, padding: "16px 18px", marginBottom: 12
                      }}>
                        {/* Header */}
                        <div style={{ display: "flex", alignItems: "flex-start", gap: 12, marginBottom: 10 }}>
                          <span style={{ fontSize: 20, lineHeight: 1, color: isLongerBetter ? "#22c55e" : "#fb923c", fontWeight: 900 }}>{isLongerBetter ? "▲" : "▼"}</span>
                          <div style={{ flex: 1 }}>
                            <div style={{ fontSize: 15, fontWeight: 600, color: "#f1f5f9", marginBottom: 2 }}>
                              {be.dur}J-Festgeld vs. {be.shorter}J-Rollen
                            </div>
                            <div style={{ display: "flex", gap: 16, fontSize: 12, color: "#94a3b8", flexWrap: "wrap" }}>
                              <span>{be.dur} Jahre: <strong style={{ color: "#f1f5f9" }}>{longerRate}% p.a.</strong></span>
                              <span>{be.shorter} Jahr{be.shorter > 1 ? "e" : ""}: <strong style={{ color: "#f1f5f9" }}>{shorterRate}% p.a.</strong></span>
                              <span style={{ color: isLongerBetter ? "#22c55e" : "#60a5fa", fontWeight: 600 }}>
                                {isLongerBetter ? `+${advantageBps}% Vorteil für ${be.dur}J` : `+${advantageBps}% Vorteil für ${be.shorter}J`}
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* Fortschrittsbalken mit Skala */}
                        <div style={{ marginBottom: 12 }}>
                          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, color: "#475569", marginBottom: 3 }}>
                            <span>kein Unterschied</span>
                            <span>geringer Vorteil</span>
                            <span>deutlicher Vorteil</span>
                          </div>
                          <div style={{ width: "100%", height: 8, background: "#1e293b", borderRadius: 4, overflow: "hidden" }}>
                            <div style={{
                              height: "100%", borderRadius: 4,
                              width: `${pct}%`,
                              background: isLongerBetter
                                ? `linear-gradient(to right, #16a34a, #22c55e)`
                                : `linear-gradient(to right, #1d4ed8, #60a5fa)`,
                              transition: "width 0.5s ease"
                            }} />
                          </div>
                          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, color: "#334155", marginTop: 2 }}>
                            <span>0%</span><span>0,15%</span><span>0,3%+</span>
                          </div>
                        </div>

                        {/* Individuelle Erklärung */}
                        <div style={{
                          background: "rgba(0,0,0,0.2)", borderLeft: `3px solid ${empfehlungColor}`,
                          borderRadius: "0 8px 8px 0", padding: "10px 14px", fontSize: 13,
                          color: "#94a3b8", lineHeight: 1.6
                        }}>
                          <span style={{ color: empfehlungColor, fontWeight: 600, marginRight: 6 }}>💬 Einschätzung:</span>
                          {empfehlung}
                        </div>
                      </div>
                    );
                  })}

                  <div className="info-box" style={{ marginTop: 4 }}>
                    <strong>Wie wird das berechnet?</strong> Der Vergleich zeigt, ob der höhere Zinssatz einer längeren Laufzeit den Vorteil des flexibleren Wiederanlegens nach kürzerer Laufzeit überwiegt. Ein Vorteil von z.B. +0,10% bedeutet: Das längere Festgeld bringt über die gesamte Anlagedauer 0,10% mehr Gesamtrendite als das kürzere, immer wieder verlängerte.
                  </div>
                </div>
              )}

              {/* Tab: Eigene Stückelung */}
              {activeTab === "custom" && (() => {
                const ratesForCalc = {};
                for (const k in rates) ratesForCalc[k] = (rates[k] || 0) / 100;
                const tf = taxFreeMode === "exhausted" ? 0 : (taxFree || 0);

                const updateTranche = (id, field, value) => {
                  setCustomTranches(prev => prev.map(t => t.id === id ? { ...t, [field]: value } : t));
                  setCustomResult(null);
                };

                const updateSeqStep = (id, idx, value) => {
                  setCustomTranches(prev => prev.map(t => {
                    if (t.id !== id) return t;
                    const seq = [...t.sequence];
                    seq[idx] = value;
                    return { ...t, sequence: seq };
                  }));
                  setCustomResult(null);
                };

                const addSeqStep = (id) => {
                  setCustomTranches(prev => prev.map(t =>
                    t.id === id ? { ...t, sequence: [...t.sequence, ""] } : t
                  ));
                };

                const removeSeqStep = (id, idx) => {
                  setCustomTranches(prev => prev.map(t => {
                    if (t.id !== id) return t;
                    const seq = t.sequence.filter((_, i) => i !== idx);
                    return { ...t, sequence: seq.length ? seq : [""] };
                  }));
                  setCustomResult(null);
                };

                const addTranche = () => {
                  const nextId = Math.max(...customTranches.map(t => t.id)) + 1;
                  const labels = ["A","B","C","D","E","F"];
                  setCustomTranches(prev => [...prev, { id: nextId, label: `Tranche ${labels[prev.length] || nextId}`, amount: "", sequence: [""] }]);
                };

                const removeTranche = (id) => {
                  if (customTranches.length <= 1) return;
                  setCustomTranches(prev => prev.filter(t => t.id !== id));
                  setCustomResult(null);
                };

                const runCustom = () => {
                  const parsed = customTranches.map(t => ({
                    ...t,
                    amount: parseFloat(t.amount) || 0,
                    sequence: t.sequence.map(s => parseInt(s)).filter(s => s > 0),
                  })).filter(t => t.amount > 0 && t.sequence.length > 0);
                  if (!parsed.length) return;
                  const res = calcCustomStrategy(parsed, ratesForCalc, years, tf);
                  setCustomResult(res);
                };

                const resetCustom = () => {
                  const share = Math.round(capital / 3);
                  setCustomTranches([
                    { id: 1, label: "Tranche A", amount: String(share), sequence: ["1", "3", "2"] },
                    { id: 2, label: "Tranche B", amount: String(share), sequence: ["2", "1", "3"] },
                    { id: 3, label: "Tranche C", amount: String(capital - share * 2), sequence: ["3", "3"] },
                  ]);
                  setCustomResult(null);
                };

                // Compute maturities for display
                const getMaturities = (sequence) => {
                  const mats = [];
                  let t = 0;
                  for (const s of sequence) {
                    const d = parseInt(s);
                    if (d > 0) { t += d; if (t <= years) mats.push(t); }
                  }
                  return mats;
                };

                const totalCustomCapital = customTranches.reduce((s, t) => s + (parseFloat(t.amount) || 0), 0);
                const capitalDiff = totalCustomCapital - capital;

                return (
                  <div className="card">
                    <div className="card-title">🔧 Eigene Stückelung</div>

                    <div className="info-box" style={{ marginBottom: 16 }}>
                      <strong>So funktioniert es:</strong> Geben Sie für jede Tranche einen Betrag und eine Laufzeit-Sequenz ein. Z.B. Sequenz <strong>1 → 3 → 2</strong> bedeutet: erst 1 Jahr, dann 3 Jahre, dann 2 Jahre anlegen. Die Gesamtlaufzeit muss nicht Ihrer Anlagedauer entsprechen – übrig bleibende Jahre werden mit dem letzten verfügbaren Zinssatz aufgefüllt.
                    </div>

                    {/* Kapital-Hinweis */}
                    {Math.abs(capitalDiff) > 1 && (
                      <div className="warning" style={{ marginBottom: 12 }}>
                        {capitalDiff > 0
                          ? `⚠️ Summe der Tranchen (${fmtInt(totalCustomCapital)} €) ist ${fmtInt(capitalDiff)} € höher als Ihre Anlagesumme (${fmtInt(capital)} €).`
                          : `⚠️ Summe der Tranchen (${fmtInt(totalCustomCapital)} €) ist ${fmtInt(Math.abs(capitalDiff))} € niedriger als Ihre Anlagesumme (${fmtInt(capital)} €).`
                        }
                      </div>
                    )}

                    {/* Tranchen */}
                    {customTranches.map((tranche, ti) => {
                      const mats = getMaturities(tranche.sequence);
                      const seqSum = tranche.sequence.reduce((s, v) => s + (parseInt(v) || 0), 0);
                      return (
                        <div key={tranche.id} style={{ background: "rgba(15,23,42,0.6)", border: "1px solid #1e2d45", borderRadius: 12, padding: "16px", marginBottom: 12 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 12, flexWrap: "wrap" }}>
                            <div style={{ width: 32, height: 32, background: ["#60a5fa","#a78bfa","#f472b6","#fb923c","#4ade80","#fbbf24"][ti % 6] + "30", border: `1px solid ${["#60a5fa","#a78bfa","#f472b6","#fb923c","#4ade80","#fbbf24"][ti % 6]}`, borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 14, fontWeight: 700, color: ["#60a5fa","#a78bfa","#f472b6","#fb923c","#4ade80","#fbbf24"][ti % 6], flexShrink: 0 }}>
                              {["A","B","C","D","E","F"][ti] || ti+1}
                            </div>
                            <input
                              style={{ background: "transparent", border: "none", borderBottom: "1px solid #334155", color: "#f1f5f9", fontSize: 13, fontWeight: 600, width: 100, outline: "none", padding: "2px 0" }}
                              value={tranche.label}
                              onChange={e => updateTranche(tranche.id, "label", e.target.value)}
                            />
                            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                              <input className="rate-input" type="number" min="0" placeholder="Betrag"
                                value={tranche.amount}
                                onChange={e => updateTranche(tranche.id, "amount", e.target.value)}
                                style={{ width: 110 }}
                              />
                              <span style={{ color: "var(--muted)", fontSize: 13 }}>€</span>
                            </div>
                            {customTranches.length > 1 && (
                              <button onClick={() => removeTranche(tranche.id)} style={{ marginLeft: "auto", background: "rgba(239,68,68,0.1)", border: "1px solid rgba(239,68,68,0.3)", borderRadius: 6, color: "#f87171", cursor: "pointer", padding: "4px 8px", fontSize: 12 }}>✕ Entfernen</button>
                            )}
                          </div>

                          {/* Sequenz-Editor */}
                          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                            <span style={{ fontSize: 12, color: "var(--muted)", minWidth: 60 }}>Sequenz:</span>
                            {tranche.sequence.map((step, si) => (
                              <div key={si} style={{ display: "flex", alignItems: "center", gap: 4 }}>
                                {si > 0 && <span style={{ color: "#475569", fontSize: 16 }}>→</span>}
                                <div style={{ position: "relative" }}>
                                  <input className="rate-input" type="number" min="1" max="15" placeholder="J"
                                    value={step}
                                    onChange={e => updateSeqStep(tranche.id, si, e.target.value)}
                                    style={{ width: 56, textAlign: "center" }}
                                  />
                                  <span style={{ position: "absolute", right: -2, top: -8, fontSize: 9, color: "var(--muted)" }}>J</span>
                                </div>
                                {tranche.sequence.length > 1 && (
                                  <button onClick={() => removeSeqStep(tranche.id, si)} style={{ background: "none", border: "none", color: "#475569", cursor: "pointer", fontSize: 12, padding: "0 2px" }}>✕</button>
                                )}
                              </div>
                            ))}
                            <button onClick={() => addSeqStep(tranche.id)} style={{ background: "rgba(59,130,246,0.1)", border: "1px solid rgba(59,130,246,0.3)", borderRadius: 6, color: "#60a5fa", cursor: "pointer", padding: "4px 10px", fontSize: 12 }}>+ Schritt</button>
                          </div>

                          {/* Vorschau */}
                          <div style={{ marginTop: 10, fontSize: 12, color: "var(--muted)", display: "flex", gap: 16, flexWrap: "wrap" }}>
                            <span>Gesamtlaufzeit in Sequenz: <strong style={{ color: seqSum >= years ? "#22c55e" : "#f59e0b" }}>{seqSum} Jahre</strong></span>
                            {mats.length > 0 && <span>Auszahlungen in Jahr: <strong style={{ color: "#60a5fa" }}>{mats.join(", ")}</strong></span>}
                            {tranche.amount && <span>Zinssätze: {tranche.sequence.map((s,si) => { const d=parseInt(s); return d>0 ? `${d}J@${(lookupRate(ratesForCalc,d)*100).toFixed(2)}%` : null; }).filter(Boolean).join(" → ")}</span>}
                          </div>
                        </div>
                      );
                    })}

                    <div style={{ display: "flex", gap: 8, marginBottom: 16, flexWrap: "wrap" }}>
                      <button className="btn btn-secondary" style={{ fontSize: 12, padding: "8px 14px" }} onClick={addTranche}>+ Tranche hinzufügen</button>
                      <button className="btn btn-secondary" style={{ fontSize: 12, padding: "8px 14px" }} onClick={resetCustom}>📋 Beispiel laden (1→3→2 / 2→1→3 / 3→3)</button>
                    </div>

                    <button className="btn btn-primary" style={{ width: "100%", justifyContent: "center" }} onClick={runCustom}>
                      🔍 Eigene Stückelung berechnen
                    </button>

                    {/* Ergebnis */}
                    {customResult && (
                      <div style={{ marginTop: 20 }}>
                        <div style={{ background: "rgba(251,191,36,0.08)", border: "1px solid rgba(251,191,36,0.3)", borderRadius: 12, padding: "16px 20px", marginBottom: 16 }}>
                          <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: 1, color: "#fbbf24", marginBottom: 6 }}>Ergebnis Ihrer Stückelung</div>
                          <div style={{ fontSize: 32, fontWeight: 700, fontFamily: "'Space Grotesk',sans-serif", color: "#fbbf24" }}>{fmtInt(customResult.endValue)} €</div>
                          <div style={{ fontSize: 14, color: "#94a3b8", marginTop: 4 }}>
                            +{fmtInt(customResult.profit)} € Gewinn · {customResult.returnPct.toFixed(2)}% Rendite
                          </div>
                          {results && (
                            <div style={{ marginTop: 10, fontSize: 13, color: "#94a3b8" }}>
                              Vergleich mit bestem Algorithmus-Ergebnis ({results.best.name}):
                              {" "}<strong style={{ color: customResult.endValue >= results.best.endValue ? "#22c55e" : "#f87171" }}>
                                {customResult.endValue >= results.best.endValue
                                  ? `+${fmtInt(customResult.endValue - results.best.endValue)} € besser`
                                  : `-${fmtInt(results.best.endValue - customResult.endValue)} € schlechter`}
                              </strong>
                            </div>
                          )}
                        </div>

                        {/* Auszahlungskalender */}
                        <div style={{ marginBottom: 12 }}>
                          <div style={{ fontSize: 13, fontWeight: 600, color: "#94a3b8", marginBottom: 10, textTransform: "uppercase", letterSpacing: 0.5 }}>Auszahlungskalender</div>
                          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))", gap: 8 }}>
                            {Array.from({ length: years }, (_, i) => i + 1).map(yr => {
                              const maturingTranches = customTranches.filter(t => getMaturities(t.sequence).includes(yr));
                              return (
                                <div key={yr} style={{ background: maturingTranches.length > 0 ? "rgba(34,197,94,0.08)" : "rgba(30,41,59,0.4)", border: `1px solid ${maturingTranches.length > 0 ? "rgba(34,197,94,0.25)" : "#1e2d45"}`, borderRadius: 8, padding: "10px 12px" }}>
                                  <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 4 }}>Jahr {yr}</div>
                                  {maturingTranches.length > 0
                                    ? maturingTranches.map(t => <div key={t.id} style={{ fontSize: 12, color: "#22c55e", fontWeight: 600 }}>✓ {t.label}</div>)
                                    : <div style={{ fontSize: 12, color: "#334155" }}>– keine Fälligkeit</div>
                                  }
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Tab: Erläuterungen */}
              {activeTab === "erklaerung" && <ErklaerungTab years={years} />}
              <div style={{ display: "flex", gap: 10, marginTop: 4 }}>
                <button className="btn btn-secondary" style={{ flex: 1, justifyContent: "center" }} onClick={exportCSV}>
                  📄 CSV exportieren
                </button>
              </div>

              {/* Footer Info */}
              <div style={{ marginTop: 16, fontSize: 11, color: "var(--muted)", lineHeight: 1.7, textAlign: "center" }}>
                * Alle Berechnungen ohne Gewähr. Abgeltungsteuer 26,375% zzgl. Solidaritätszuschlag. Keine Kirchensteuer berücksichtigt.
                Mehrjährige Festgelder: Einfacher Zins, Zins erst am Laufzeitende. Keine Anlageberatung.
              </div>
            </div>
          )}

          {/* Welcome wenn noch keine Berechnung – gleiche Breite wie Ergebnisse */}
          {!results && !loading && (
            <div style={{ width: "100%" }}>
              {/* Unsichtbarer Spacer der die volle Container-Breite erzwingt */}
              <div style={{ width: "100%", height: 0, overflow: "hidden" }}>
                <div style={{ width: "100%", minWidth: 700 }} />
              </div>
              <div className="card" style={{ textAlign: "center", padding: "40px 24px", width: "100%" }}>
                <div style={{ fontSize: 48, marginBottom: 16 }}>📊</div>
                <div style={{ fontSize: 20, fontWeight: 700, marginBottom: 8, fontFamily: "'Space Grotesk',sans-serif" }}>
                  Finden Sie Ihre optimale Festgeldstrategie
                </div>
                <div style={{ color: "var(--muted)", fontSize: 14, lineHeight: 1.7, maxWidth: 440, margin: "0 auto 24px" }}>
                  Geben Sie Ihre Anlagesumme und die aktuellen Zinsen ein. Die App vergleicht automatisch alle Strategien und empfiehlt die beste.
                </div>
                <button className="btn btn-primary" onClick={() => { fillExample(); setTimeout(calculate, 50); }}>
                  🚀 Demo starten (60.000€, 6 Jahre)
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
