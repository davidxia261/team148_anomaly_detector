// global set up for index.html
// global variables
'use strict';




const $ = id => document.getElementById(id);
const fmt = d3.format(',d');
const dec = d3.format(',.2f');


// for missing numbers and displays
const num = v => v == null || String(v).trim() === '' || !Number.isFinite(+v) ? null : +v;
const integer = v => num(v) === null ? 'Not available' : fmt(Math.round(+v));
const pct = v => num(v) === null ? 'Not available' : dec(+v) + '%';

// names and colors for each of the models we use
const names = {
    stat: 'Statistical',
    iforest: 'Isolation Forest',
    eb: 'Empirical Bayes',
    ctx: 'Context-adjusted Bayes'
};

const colors = {
    stat: '#5c6f82',
    iforest: '#8aa0b8',
    eb: '#4f78a8',
    ctx: '#2f5f8f'
};

const models = Object.keys(names);

const metrics = {
    rate: 'Flagged providers (%)',
    flagged: 'Flagged providers',
    claims: 'Opioid claims',
    providers: 'Providers',
    mortality: 'Deaths per 100,000 residents',
    coverage: 'Alternative score coverage (%)'
};

// const palette = ['#e4f2f2', '#add8d9', '#6ab4bb', '#2f8c98', '#115466'];
const palette = ['#edf3f9', '#cddced', '#9fbddb', '#5f8fbd', '#2f5f8f'];

const missing = '#d9dfe2';


// store our datasets and geographic lookups with these vairables
let D = {};
let stateNames = {};
let stateIds = {};
let countyNames = {};

// defaults
let current = { year: 2024, model: 'ctx', scope: 'US', metric: 'rate', county: null };
let thresholdIndex = null;
let thresholdKey = '';

// csv files and location were they are on local macbook 
// so we might need to CHANGE here
const root = 'bayesian_detection/dashboard_data/';
const files = [
    'national', 'state', 'county', 'specialty', 'peer', 'agreement',
    'histograms', 'thresholds', 'shrinkage', 'model_cutoffs', 'iforest_coverage'
];

const numericFields = new Set([
    'year', 'n_providers', 'opioid_claims', 'total_claims', 'stat_flagged',
    'iforest_flagged', 'eb_flagged', 'ctx_flagged', 'stat_rate_pct',
    'iforest_rate_pct', 'eb_rate_pct', 'ctx_rate_pct', 'deaths', 'population',
    'mortality_rate_per_100k', 'mortality_rate_ci_lower', 'mortality_rate_ci_upper',
    'both', 'union', 'jaccard', 'bin_lo', 'bin_hi', 'count', 'underflow',
    'overflow', 'threshold', 'flagged_pct', 'n_scored', 'median_prior_weight_pct',
    'median_absolute_change_pp', 'validation_cutoff', 'target_fraction',
    'realized_fraction', 'score_available', 'flagged', 'flagged_scored',
    'positive_claims', 'score_coverage_pct', 'recorded_flag_rate_pct',
    'flag_rate_among_scored_pct'
]);

// convert numeric columns 

function parse(r) {
    Object.keys(r).forEach(k => {
        if (numericFields.has(k)) {
            r[k] = num(r[k]);
        }
    });
    return r;
}

function setText(id, s) {
    $(id).textContent = s;
}

function scopeName() {
    return current.scope === 'US' ? 'United States' : stateNames[current.scope] || current.scope;
}


// note: we don't have bayesian scores for 2022 because we used it for training

function available() {
    return current.year !== 2022 || !['eb', 'ctx'].includes(current.model);
}

// using year and state, we get the data
function scoped(key) {
    return D[key].filter(d => d.year === current.year && d.scope === current.scope);
}

// we use this for getting either the national or state level summary we need for the visual
function summary() {
    return current.scope === 'US'
        ? D.national.find(d => d.year === current.year)
        : D.state.find(d => d.year === current.year && d.state === current.scope);
}


// for some reason we don't have all the isolation forest scores???
// need to ask Aiden for this I think...
function coverage(scope = current.scope, county = null) {
    return D.iforest_coverage.find(d =>
        d.year === current.year &&
        (county
            ? d.level === 'county' && d.state === scope && d.county_fips === county
            : scope === 'US'
                ? d.level === 'national'
                : d.level === 'state' && d.state === scope)
    );
}

// helpr for county county data
function countyRows() {
    return D.county.filter(d => d.year === current.year && (current.scope === 'US' || d.state === current.scope));
}

// cutoff for flag providers for each model
function cutoff(model = current.model) {
    return model === 'stat' ? 3 : (D.model_cutoffs.find(d => d.model === model) || {}).validation_cutoff;
}

// hover functions



function showTip(text) {
    const t = $('tooltip');
    t.textContent = text;
    t.hidden = false;
    moveTip();
}

function moveTip() {
    const e = d3.event;
    if (!e || e.clientX === undefined) {
        return;
    }
    const t = $('tooltip');
    t.style.left = Math.max(5, Math.min(e.clientX + 14, window.innerWidth - t.offsetWidth - 8)) + 'px';
    t.style.top = Math.max(5, Math.min(e.clientY + 14, window.innerHeight - t.offsetHeight - 8)) + 'px';
}

function hideTip() {
    $('tooltip').hidden = true;
}

function hover(sel, fn) {
    return sel
        .on('mouseenter', function (d) { showTip(fn(d)); })
        .on('mousemove', moveTip)
        .on('mouseleave', hideTip);
}

function activate(sel, fn) {
    return sel
        .on('click', fn)
        .on('keydown', function (d) {
            if (d3.event.key === 'Enter' || d3.event.key === ' ') {
                d3.event.preventDefault();
                fn.call(this, d);
            }
        });
}

function chooseState(s) {
    current.scope = s;
    current.county = null;
    $('stateDropdown').value = s;
    render();
}

function chooseCounty(id) {
    current.county = id;
    renderDetails();
    if (typeof renderMortality === 'function') {
        renderMortality();
    }
    d3.selectAll('.geo').classed('selected', d => String(d.id) === id);
}

function fieldVal(r, metric = current.metric, isCounty = false) {
    if (!r) {
        return null;
    }
    switch (metric) {
        case 'rate':
            return isCounty && r.n_providers < 20 ? null : r[current.model + '_rate_pct'];
        case 'flagged':
            return isCounty && r.n_providers < 20 ? null : r[current.model + '_flagged'];
        case 'claims':
            return r.opioid_claims;
        case 'providers':
            return r.n_providers;
        case 'mortality':
            return r.mortality_rate_per_100k ?? null;
        case 'coverage':
            return (coverage(r.state || 'US', isCounty ? r.county_fips : null) || {}).score_coverage_pct ?? null;
        default:
            return null;
    }
}

function metricFmt(v) {
    return num(v) === null
        ? 'Not available'
        : ['rate', 'coverage'].includes(current.metric)
            ? pct(v)
            : current.metric === 'mortality'
                ? dec(v)
                : integer(v);
}

// main stats for user:

function renderSummary() {
    const r = summary() || {};
    const c = coverage();

    setText('scopeNote', `${scopeName()} · ${current.year} · ${names[current.model]}${current.year === 2022 ? ' · training year' : ''}`);

    const vals = [
        ['Number of Providers', integer(r.n_providers)],
        ['Number Opioid claims', integer(r.opioid_claims)],
        ['Recorded flags', integer(r[current.model + '_flagged'])],
        ['Recorded flag rate', pct(r[current.model + '_rate_pct'])]
    ];

    $('kpis').replaceChildren(...vals.map(([k, v]) => {
        const el = document.createElement('div');
        el.className = 'kpi';
        const a = document.createElement('span');
        const b = document.createElement('strong');
        a.textContent = k;
        b.textContent = v;
        el.append(a, b);
        return el;
    }));

    // setText(
    //     'coverageNote',
    //     !available()
    //         ? 'Bayesian scores are unavailable for 2022, the training year. Choose 2023 or 2024 to explore Bayesian results.'
    //         : current.model === 'iforest'
    //             // ? `Alternative score coverage: ${pct(c?.score_coverage_pct)} (${integer(c?.score_available)} / ${integer(c?.n_providers)}). Recorded flag rate among score-present records: ${pct(c?.flag_rate_among_scored_pct)}. Eligibility and score provenance remain unverified; full-cohort flags are descriptive.`
    //             // : 'Scores identify deviations from modeled expectations; flags are not evidence of misconduct. Rates use the scored cohort as denominator.'
    // );
}


function renderDetails() {
    const isCounty = !!current.county;
    const r = isCounty ? countyRows().find(d => d.county_fips === current.county) : summary();
    const c = coverage(current.scope, current.county);
    const name = isCounty ? (countyNames[current.county] || current.county) + ' · ' + scopeName() : scopeName();

    const el = $('details');
    el.replaceChildren();

    const title = document.createElement('h3');
    title.textContent = name;
    el.append(title);

    let rows = [
        ['Providers', integer(r?.n_providers)],
        ['Opioid claims', integer(r?.opioid_claims)],
        ['Recorded flags', isCounty && r?.n_providers < 20 ? 'Small group' : integer(r?.[current.model + '_flagged'])],
        ['Recorded flag rate', isCounty && r?.n_providers < 20 ? 'Small group' : pct(r?.[current.model + '_rate_pct'])],
        // [How come only some of the datapoints have an alternative score?]
        // ['Alternative score coverage', pct(c?.score_coverage_pct)]
    ];

    // show mortality if we are looking at the counties

    if (isCounty) {
        rows.push(['Opioid deaths / 100k', num(r?.mortality_rate_per_100k) === null ? 'Not available' : dec(r.mortality_rate_per_100k)]);
    } else {
        rows.push(['County observations', integer(countyRows().length)]);
    }

    rows.forEach(([k, v]) => {
        const row = document.createElement('div');
        row.className = 'detail-row';
        const a = document.createElement('span');
        const b = document.createElement('strong');
        a.textContent = k;
        b.textContent = v;
        row.append(a, b);
        el.append(row);
    });

    const p = document.createElement('p');
    p.className = 'chart-note';
    p.textContent = isCounty
        ? 'County selection highlights the corresponding mortality point. Other charts retain the state scope.'
        : current.scope === 'US'
            ? 'Select a state on the map or use the geography dropdown.'
            : 'Select a county for local detail. Gray areas indicate unavailable data or small groups.';
    el.append(p);
}

// interactivity?

function renderMap() {
    const countyMode = current.scope !== 'US' || current.metric === 'mortality';
    const stateMode = !countyMode;
    const rows = stateMode ? D.state.filter(d => d.year === current.year) : countyRows();
    const map = new Map(rows.map(r => [stateMode ? r.state_id : r.county_fips, r]));

    // boundaries
    let feats = stateMode
        ? D.states.filter(f => stateIds[String(f.id)])
        : D.counties.filter(f => stateIds[String(f.id).slice(0, 2)] && (current.scope === 'US' || String(f.id).startsWith(stateIds[current.scope]))); // stateIds supports FIPS and abbreviations

    if (stateMode) {
        feats = D.states.filter(f => stateNames[stateIds[String(f.id)]]);
    }

    let svg = d3.select('#choropleth');
    svg.selectAll('*').remove();
    const group = svg.append('g');
    let proj = d3.geoAlbersUsa();
    const collection = { type: 'FeatureCollection', features: feats };

    if (feats.length) {
        proj.fitExtent([[20, 15], [840, 455]], collection);
    }

    const path = d3.geoPath(proj);
    const values = rows.map(r => fieldVal(r, current.metric, countyMode)).filter(v => num(v) !== null);
    const max = d3.max(values) || 1;
    let scale = d3.scaleQuantize().domain([0, max]).range(palette);

    if (current.metric === 'coverage') {
        scale.domain([0, 100]);
    }

    const fmtValue = metricFmt;
    const shape = group.selectAll('path')
        .data(feats)
        .enter()
        .append('path')
        .attr('class', 'geo')
        .attr('d', path)
        .attr('fill', f => {
            const v = fieldVal(map.get(String(f.id)), current.metric, countyMode);
            return num(v) === null ? missing : scale(v);
        })
        .attr('tabindex', stateMode ? 0 : current.scope === 'US' ? -1 : 0)
        .attr('role', 'button')
        .attr('aria-label', f => `${f.properties.name}: ${fmtValue(fieldVal(map.get(String(f.id)), current.metric, countyMode))}`)
        .classed('selected', f => String(f.id) === current.county);

    hover(shape, f => `${f.properties.name}\n${metrics[current.metric]}: ${fmtValue(fieldVal(map.get(String(f.id)), current.metric, countyMode))}\nProviders: ${integer(map.get(String(f.id))?.n_providers)}`);
    
    // users can go from national to state to county level

    activate(shape, f => {
        hideTip();
        if (stateMode) {
            chooseState(stateIds[String(f.id)]);
        } else if (current.scope === 'US') {
            chooseState(stateIds[String(f.id).slice(0, 2)]);
            chooseCounty(String(f.id));
        } else {
            chooseCounty(String(f.id));
        }
    });

    if (countyMode && current.scope === 'US') {
        group.append('path')
            .datum({ type: 'FeatureCollection', features: D.states.filter(f => stateNames[stateIds[String(f.id)]]) })
            .attr('d', path)
            .attr('fill', 'none')
            .attr('stroke', '#879ca5')
            .attr('stroke-width', '.7')
            .attr('pointer-events', 'none');
    }

    setText('mapTitle', `${scopeName()} · ${countyMode ? 'County' : 'State'} map`);
    setText('mapNote', `${metrics[current.metric]} · ${current.year}. ${countyMode ? 'County rates and flag counts with fewer than 20 providers are gray.' : 'Select a state to drill down.'} Color scale recalculates with the selection.`);
    $('back').hidden = current.scope === 'US';

    const leg = $('legend');
    leg.replaceChildren();
    palette.forEach(color => {
        const [a, b] = scale.invertExtent(color);
        const s = document.createElement('span');
        const i = document.createElement('i');
        i.className = 'swatch';
        i.style.background = color;
        s.append(i, `${fmtValue(a)} – ${fmtValue(b)}`);
        leg.append(s);
    });

    const s = document.createElement('span');
    const i = document.createElement('i');
    i.className = 'swatch';
    i.style.background = missing;
    s.append(i, 'Unavailable / small group');
    leg.append(s);

    const assigned = d3.sum(rows, d => d.n_providers);
    if (countyMode && summary()) {
        const difference = summary().n_providers - assigned;
        const unshown = rows.filter(r => !feats.some(f => String(f.id) === r.county_fips)).reduce((n, r) => n + r.n_providers, 0);
        if (difference || unshown) {
            const n = document.createElement('span');
            n.textContent = `Not in county rows: ${integer(difference)}; rows without displayed boundary: ${integer(unshown)}.`;
            leg.append(n);
        }
    }
}

// chart helpers:


const extraRenderers = [];
const extraSetup = [];



//

function frame(id, w = 560, h = 285, m = { top: 15, right: 20, bottom: 47, left: 60 }) {
    const svg = d3.select('#' + id).attr('viewBox', `0 0 ${w} ${h}`);
    svg.selectAll('*').remove();
    return {
        svg,
        g: svg.append('g').attr('transform', `translate(${m.left},${m.top})`),
        w: w - m.left - m.right,
        h: h - m.top - m.bottom,
        m
    };
}

// messaage in case there is no data

function empty(id, message) {
    const f = frame(id);
    f.svg.append('text')
        .attr('x', 280)
        .attr('y', 135)
        .attr('text-anchor', 'middle')
        .attr('font-size', 13)
        .text(message);
}

// draw axses

function axis(g, scale, side, x, y, tick) {
    let a = (side === 'bottom' ? d3.axisBottom : side === 'left' ? d3.axisLeft : d3.axisRight)(scale).ticks(5);
    if (tick) {
        a.tickFormat(tick);
    }
    g.append('g')
        .attr('class', 'axis')
        .attr('transform', `translate(${x},${y})`)
        .call(a);
}

function xlabel(f, label) {
    f.g.append('text')
        .attr('x', f.w / 2)
        .attr('y', f.h + 38)
        .attr('text-anchor', 'middle')
        .attr('font-size', 12)
        .text(label);
}

function ylabel(f, label) {
    f.g.append('text')
        .attr('transform', 'rotate(-90)')
        .attr('x', -f.h / 2)
        .attr('y', -f.m.left + 14)
        .attr('text-anchor', 'middle')
        .attr('font-size', 11)
        .text(label);
}


// compare the flag rates across different specialties
function renderSpecialty() {
    // setText('specialtyNote', `Top 12 specialties by ${names[current.model]} recorded flag rate; minimum 100 providers.`);

    setText('specialtyNote', `Top 12 specialties with greatest number of recorded flags`);
    // we will only use specialties with at least 100 providers
    const rows = scoped('specialty')
        .filter(d => d.n_providers >= 100 && num(d[current.model + '_rate_pct']) !== null)
        .sort((a, b) => b[current.model + '_rate_pct'] - a[current.model + '_rate_pct'])
        .slice(0, 12);

    if (!rows.length) {
        return empty('specialtyChart', 'No eligible specialty rates');
    }

    const f = frame('specialtyChart', 560, 330, { top: 8, right: 52, bottom: 45, left: 185 });
    const x = d3.scaleLinear().domain([0, d3.max(rows, d => d[current.model + '_rate_pct']) || 1]).nice().range([0, f.w]);
    const y = d3.scaleBand().domain(rows.map(d => d.specialty)).range([0, f.h]).padding(.2);

    axis(f.g, x, 'bottom', 0, f.h, d => d + '%');
    f.g.append('g')
        .attr('class', 'axis')
        .call(d3.axisLeft(y).tickFormat(s => s.length > 26 ? s.slice(0, 25) + '…' : s))
        .selectAll('text')
        .append('title')
        .text(s => s);

    const b = f.g.selectAll('rect')
        .data(rows)
        .enter()
        .append('rect')
        .attr('x', 0)
        .attr('y', d => y(d.specialty))
        .attr('width', d => x(d[current.model + '_rate_pct']))
        .attr('height', y.bandwidth())
        .attr('fill', colors[current.model]);

    hover(b, d => `${d.specialty}\nFlagged: ${integer(d[current.model + '_flagged'])} / ${integer(d.n_providers)}\nRate: ${pct(d[current.model + '_rate_pct'])}`);

    // percentages next to the bars
    f.g.selectAll('.value')
        .data(rows)
        .enter()
        .append('text')
        .attr('x', d => x(d[current.model + '_rate_pct']) + 4)
        .attr('y', d => y(d.specialty) + y.bandwidth() / 2 + 4)
        .attr('font-size', 10)
        .text(d => pct(d[current.model + '_rate_pct']));

    xlabel(f, 'Recorded flag rate (%)');
}
// anomaly scores are distributed for the selected model
function renderHistogram() {
    const rows = scoped('histograms')
        .filter(d => d.model === current.model)
        .sort((a, b) => a.bin_lo - b.bin_lo);

    if (!rows.length) {
        setText('histNote', current.model === 'iforest' ? 'Continuous alternative scores are incomplete; no full-cohort histogram.' : 'No Bayesian scores in training year.');
        return empty('histChart', 'Continuous scores unavailable');
    }

    // setText('histNote', `Binned counts, logarithmic vertical scale. Outside bins: ${integer(rows[0].underflow)} below, ${integer(rows[0].overflow)} above. Dashed line = deployed cutoff.`);
    
    setText('histNote', "Here we have the anomaly score on the x-axis and the number of providers on the y-axis");

    const f = frame('histChart');
    const x = d3.scaleLinear().domain([rows[0].bin_lo, rows[rows.length - 1].bin_hi]).range([0, f.w]);
    
    // using log scale 
    const y = d3.scaleLog().domain([1, Math.max(10, d3.max(rows, d => d.count))]).nice().range([f.h, 0]);

    axis(f.g, x, 'bottom', 0, f.h);
    axis(f.g, y, 'left', 0, 0, d3.format('~s'));

    hover(
        f.g.selectAll('rect')
            .data(rows.filter(d => d.count > 0))
            .enter()
            .append('rect')
            .attr('x', d => x(d.bin_lo))
            .attr('width', d => Math.max(1, x(d.bin_hi) - x(d.bin_lo) - .6))
            .attr('y', d => y(d.count))
            .attr('height', d => Math.max(1, f.h - y(d.count)))
            .attr('fill', colors[current.model]),
        d => `Score ${d.bin_lo} to ${d.bin_hi}\n${integer(d.count)} providers`
    );

    const t = cutoff();
    if (num(t) !== null && t >= x.domain()[0] && t <= x.domain()[1]) {
        f.g.append('line')
            .attr('x1', x(t))
            .attr('x2', x(t))
            .attr('y2', f.h)
            .attr('stroke', '#b35b36')
            .attr('stroke-width', 2)
            .attr('stroke-dasharray', '5 3');
    }

    xlabel(f, 'Anomaly score (model-specific)');
    ylabel(f, 'Providers (log scale)');
}

// how often do the different models flag the same providers:
function renderAgreement() {
    const rows = scoped('agreement');
    const f = frame('agreementChart', 560, 300, { top: 32, right: 20, bottom: 24, left: 145 });
    const active = current.year === 2022 ? models.slice(0, 2) : models;
    const step = Math.min(f.w / active.length, f.h / active.length);
    const short = { stat: 'Stat.', iforest: 'IF', eb: 'EB', ctx: 'Context' };
    const cells = [];

    active.forEach((a, i) => active.forEach((b, j) => {
        const r = rows.find(d => (d.model_a === a && d.model_b === b) || (d.model_a === b && d.model_b === a));
        const count = summary()?.[a + '_flagged'];
        cells.push({
            a,
            b,
            i,
            j,
            v: a === b ? (count > 0 ? 1 : null) : r?.jaccard ?? null,
            both: a === b ? count : r?.both,
            union: a === b ? count : r?.union
        });
    }));

    active.forEach((m, i) => {
        f.g.append('text')
            .attr('x', i * step + step / 2)
            .attr('y', -10)
            .attr('text-anchor', 'middle')
            .attr('font-size', 12)
            .text(short[m]);

        f.g.append('text')
            .attr('x', -7)
            .attr('y', i * step + step / 2 + 4)
            .attr('text-anchor', 'end')
            .attr('font-size', 11)
            .text(names[m]);
    });

    const cell = f.g.selectAll('g.cell')
        .data(cells)
        .enter()
        .append('g')
        .attr('class', 'cell')
        .attr('transform', d => `translate(${d.j * step},${d.i * step})`)
        .attr('tabindex', 0)
        .attr('role', 'button')
        .attr('aria-label', d => `${names[d.a]} and ${names[d.b]}: ${d.v === null ? 'unavailable' : pct(d.v * 100)}`);

    cell.append('rect')
        .attr('width', step - 3)
        .attr('height', step - 3)
        .attr('rx', 4)
        .attr('fill', d => d.v === null ? missing : d3.interpolateBlues(.12 + .78 * d.v));

    cell.append('text')
        .attr('x', step / 2)
        .attr('y', step / 2 + 4)
        .attr('text-anchor', 'middle')
        .style('fill', d => d.v > .6 ? 'white' : '#182d3b')
        .attr('font-size', 12)
        .text(d => d.v === null ? '—' : (d.v * 100).toFixed(1) + '%');

    const msg = d => `${names[d.a]} × ${names[d.b]}: ${d.v === null ? 'not available' : pct(d.v * 100)} · Both ${integer(d.both)} · Union ${integer(d.union)}`;
    hover(cell, msg);
    activate(cell, d => setText('agreementDetail', msg(d)));
    setText('agreementDetail', 'IF comparisons use recorded flags; score availability is incomplete.');
}

// changing the cuttofs will change the providers that do get flagged

function renderThreshold() {
    const rows = scoped('thresholds')
        .filter(d => d.model === current.model)
        .sort((a, b) => a.threshold - b.threshold);
    const slider = $('thresholdSlider');
    slider.disabled = !rows.length;

    if (!rows.length) {
        setText('thresholdNote', 'Full-cohort continuous scores unavailable.');
        setText('thresholdValue', '—');
        return empty('thresholdChart', 'Threshold analysis unavailable');
    }
    // reset the slider to closest cuttoff we havbe
    const key = [current.year, current.scope, current.model].join('/');
    if (thresholdKey !== key) {
        thresholdKey = key;
        thresholdIndex = d3.scan(rows, (a, b) => Math.abs(a.threshold - cutoff()) - Math.abs(b.threshold - cutoff()));
    }
    thresholdIndex = Math.max(0, Math.min(rows.length - 1, thresholdIndex ?? 0));
    slider.max = rows.length - 1;
    slider.value = thresholdIndex;

    const selected = rows[thresholdIndex];
    setText('thresholdValue', `${selected.threshold.toFixed(2)} · ${pct(selected.flagged_pct)}`);
    // setText('thresholdNote', `Explore precomputed score cutoffs; deployed cutoff ${cutoff().toFixed(3)}. Other charts retain deployed flags.`);

    setText('thresholdNote', "Threshold of anomaly score");

    const f = frame('thresholdChart');
    const x = d3.scaleLinear().domain(d3.extent(rows, d => d.threshold)).range([0, f.w]);
    const y = d3.scaleLinear().domain([0, d3.max(rows, d => d.flagged_pct) || 1]).nice().range([f.h, 0]);

    axis(f.g, x, 'bottom', 0, f.h);
    axis(f.g, y, 'left', 0, 0, d => d + '%');

    f.g.append('path')
        .datum(rows)
        .attr('d', d3.line().x(d => x(d.threshold)).y(d => y(d.flagged_pct)))
        .attr('fill', 'none')
        .attr('stroke', colors[current.model])
        .attr('stroke-width', 2.5);

    f.g.append('line')
        .attr('x1', x(selected.threshold))
        .attr('x2', x(selected.threshold))
        .attr('y2', f.h)
        .attr('stroke', '#b35b36')
        .attr('stroke-dasharray', '4 3');

    f.g.append('circle')
        .attr('cx', x(selected.threshold))
        .attr('cy', y(selected.flagged_pct))
        .attr('r', 5)
        .attr('fill', '#b35b36');

    xlabel(f, 'Score threshold');
    ylabel(f, 'Flagged providers (%)');
}

// counties with higher flag rates also have higher opioid mortality ... probably??
function renderMortality() {
    const rows = countyRows().filter(d => d.n_providers >= 20 && num(d.mortality_rate_per_100k) !== null && num(d[current.model + '_rate_pct']) !== null);
    setText('mortalityNote', `${integer(rows.length)} counties with reported crude rates and ≥20 providers. Missing mortality excluded; association is ecological, not causal.`);

    if (!rows.length) {
        return empty('mortalityChart', 'No matched eligible counties');
    }

    const f = frame('mortalityChart');
    const x = d3.scaleLinear().domain([0, d3.max(rows, d => d[current.model + '_rate_pct']) || 1]).nice().range([0, f.w]);
    const y = d3.scaleLinear().domain([0, d3.max(rows, d => d.mortality_rate_per_100k) || 1]).nice().range([f.h, 0]);

    axis(f.g, x, 'bottom', 0, f.h, d => d + '%');
    axis(f.g, y, 'left', 0, 0);

    const pts = f.g.selectAll('circle')
        .data(rows)
        .enter()
        .append('circle')
        .attr('cx', d => x(d[current.model + '_rate_pct']))
        .attr('cy', d => y(d.mortality_rate_per_100k))
        .attr('r', d => d.county_fips === current.county ? 6 : 3)
        .attr('fill', d => d.county_fips === current.county ? '#b35b36' : colors[current.model])
        .attr('opacity', d => d.county_fips === current.county ? 1 : .58)
        .style('cursor', 'pointer');

    hover(pts, d => `${d.county_name || countyNames[d.county_fips]}\nFlag rate: ${pct(d[current.model + '_rate_pct'])}\nDeaths / 100k: ${dec(d.mortality_rate_per_100k)}\nProviders: ${integer(d.n_providers)}`);

    pts.on('click', d => {
        hideTip();
        if (current.scope !== d.state) {
            chooseState(d.state);
        }
        chooseCounty(d.county_fips);
    });

    xlabel(f, 'Recorded flag rate (%)');
    ylabel(f, 'Opioid deaths per 100,000');
}

// how many providers are compared at each levle
function renderPeer() {
    const rows = D.peer.filter(d => d.scope === current.scope);
    const f = frame('peerChart');
    const levels = ['county', 'state', 'national'];
    // const cc = ['#147f88', '#83a8c3', '#d9ad67'];

    const cc = ['#2f5f8f', '#7f9bb8', '#c7d4e2'];

    const years = [2022, 2023, 2024];

    const x = d3.scaleBand().domain(years).range([0, f.w]).padding(.3);
    const y = d3.scaleLinear().domain([0, 100]).range([f.h, 0]);

    axis(f.g, x, 'bottom', 0, f.h, d => d);
    axis(f.g, y, 'left', 0, 0, d => d + '%');

    years.forEach(yr => {
        const rr = rows.filter(d => d.year === yr);
        const total = d3.sum(rr, d => d.n_providers);
        let base = 0;

        levels.forEach((l, i) => {
            const n = rr.find(d => d.peer_level === l)?.n_providers || 0;
            const v = total ? 100 * n / total : 0;
            const bar = f.g.append('rect')
                .datum({ l, n, v, yr })
                .attr('x', x(yr))
                .attr('y', y(base + v))
                .attr('width', x.bandwidth())
                .attr('height', y(base) - y(base + v))
                .attr('fill', cc[i])
                .attr('opacity', yr === current.year ? 1 : .65);

            hover(bar, d => `${d.yr} · ${d.l}\n${integer(d.n)} (${pct(d.v)})`);

            if (v > 8) {
                f.g.append('text')
                    .attr('x', x(yr) + x.bandwidth() / 2)
                    .attr('y', y(base + v / 2) + 4)
                    .attr('text-anchor', 'middle')
                    .style('fill', i === 0 ? 'white' : '#182d3b')
                    .attr('font-size', 11)
                    .text(v.toFixed(1) + '%');
            }
            base += v;
        });
    });

    levels.forEach((l, i) => {
        f.g.append('rect')
            .attr('x', i * 125)
            .attr('y', f.h + 28)
            .attr('width', 12)
            .attr('height', 12)
            .attr('fill', cc[i]);

        f.g.append('text')
            .attr('x', i * 125 + 17)
            .attr('y', f.h + 38)
            .attr('font-size', 11)
            .text(l);
    });

    ylabel(f, 'Share of provider records');
}

// extraRenderers.push(renderSpecialty, renderHistogram, renderAgreement, renderThreshold, renderMortality, renderPeer);
extraRenderers.push(renderSpecialty, renderHistogram, renderAgreement, renderThreshold, renderMortality);

extraSetup.push(() => {
    $('thresholdSlider').addEventListener('input', e => {
        thresholdIndex = +e.target.value;
        renderThreshold();
    });
});

// prioir contributes via bayesian framework ... probs... 
function renderShrink() {
    const rows = scoped('shrinkage');
    setText('shrinkNote', 'Context-AWARE Bayes');

    if (!rows.length) {
        return empty('shrinkChart', 'Bayesian estimates unavailable for 2022');
    }

    const f = frame('shrinkChart');
    const bands = ['1–50', '51–100', '101–500', '501–1000', '1001–5000', '5001+'];
    const x = d3.scaleBand().domain(bands).range([0, f.w]).padding(.2);
    const y = d3.scaleLinear().domain([0, d3.max(rows, d => d.median_prior_weight_pct) || 1]).nice().range([f.h, 0]);

    axis(f.g, x, 'bottom', 0, f.h, d => d);
    axis(f.g, y, 'left', 0, 0, d => d + '%');

    hover(
        f.g.selectAll('rect')
            .data(rows)
            .enter()
            .append('rect')
            .attr('x', d => x(d.claim_band))
            .attr('width', x.bandwidth())
            .attr('y', d => y(d.median_prior_weight_pct))
            .attr('height', d => f.h - y(d.median_prior_weight_pct))
            .attr('fill', colors.ctx),
        d => `${d.claim_band} total claims\nProviders: ${integer(d.n_providers)}\nPrior weight: ${pct(d.median_prior_weight_pct)}\nMedian absolute change: ${dec(d.median_absolute_change_pp)} percentage points`
    );

    xlabel(f, 'Total claims');
    ylabel(f, 'Median prior weight (%)');
}

function renderChange() {
    const r = summary();
    const a = scoped('agreement').find(d => d.model_a === 'eb' && d.model_b === 'ctx');

    if (!a || !r || r.eb_flagged === null) {
        setText('changeNote', 'Bayesian models were trained in 2022; no flags available.');
        return empty('changeChart', 'Contextual comparison unavailable');
    }

    const rows = [
        { label: 'Specialty-only flags', n: r.eb_flagged - a.both, c: colors.eb },
        { label: 'Flagged by both', n: a.both, c: '#607e90' },
        { label: 'Context-only flags', n: r.ctx_flagged - a.both, c: colors.ctx }
    ];

    // calculates and displays the number of providers whose anomaly flagging status changes when switching between two models
    setText('changeNote', `${integer(rows[0].n + rows[2].n)} providers change flagging status. WILSON NOTE: we're showing how the number of providers cha nges when swapping between models`);

    const f = frame('changeChart', 560, 285, { top: 20, right: 65, bottom: 42, left: 145 });
    const x = d3.scaleLinear().domain([0, d3.max(rows, d => d.n) || 1]).nice().range([0, f.w]);
    const y = d3.scaleBand().domain(rows.map(d => d.label)).range([0, f.h]).padding(.35);

    axis(f.g, x, 'bottom', 0, f.h);
    f.g.append('g').attr('class', 'axis').call(d3.axisLeft(y));

    hover(
        f.g.selectAll('rect')
            .data(rows)
            .enter()
            .append('rect')
            .attr('y', d => y(d.label))
            .attr('height', y.bandwidth())
            .attr('width', d => x(d.n))
            .attr('fill', d => d.c),
        d => `${d.label}: ${integer(d.n)}`
    );

    f.g.selectAll('.count')
        .data(rows)
        .enter()
        .append('text')
        .attr('x', d => x(d.n) + 5)
        .attr('y', d => y(d.label) + y.bandwidth() / 2 + 4)
        .attr('font-size', 12)
        .text(d => integer(d.n));

    xlabel(f, 'Provider count');
}

// placeholders ... for now:
function renderExamples() {
    const rows = [
        { label: 'Example A', n: 50, y: 20, a: 2, b: 18, lo: 0, hi: 28 },
        { label: 'Example B', n: 500, y: 200, a: 2, b: 18, lo: 1.2, hi: 26.4 },
        { label: 'Example C', n: 100, y: 4, a: 2, b: 18, lo: 1, hi: 28 },
        { label: 'Example D', n: 200, y: 30, a: 6, b: 34, lo: 5, hi: 28.5 }
    ];

    const f = frame('exampleChart', 560, 285, { top: 15, right: 25, bottom: 48, left: 90 });
    const x = d3.scaleLinear().domain([0, 50]).range([0, f.w]);
    const y = d3.scaleBand().domain(rows.map(d => d.label)).range([0, f.h]).padding(.45);

    axis(f.g, x, 'bottom', 0, f.h, d => d + '%');
    f.g.append('g').attr('class', 'axis').call(d3.axisLeft(y));

    rows.forEach(d => {
        const yy = y(d.label) + y.bandwidth() / 2;
        const g = f.g.append('g').datum(d);

        g.append('line')
            .attr('x1', x(d.lo))
            .attr('x2', x(d.hi))
            .attr('y1', yy)
            .attr('y2', yy)
            .attr('stroke', '#89bcc5')
            .attr('stroke-width', 8)
            .attr('stroke-linecap', 'round');

        g.append('circle')
            .attr('cx', x(100 * d.a / (d.a + d.b)))
            .attr('cy', yy)
            .attr('r', 5)
            .attr('fill', '#147f88');

        const xx = x(100 * d.y / d.n);
        g.append('path')
            .attr('d', `M${xx - 5},${yy - 5}l10,10m-10,0l10,-10`)
            .attr('stroke', '#b35b36')
            .attr('stroke-width', 2.5);

        hover(g, () => `${d.label} (synthetic)\n${d.y} / ${d.n} opioid claims\nExpected: ${pct(100 * d.a / (d.a + d.b))}\nObserved: ${pct(100 * d.y / d.n)}\nPredictive interval: ${d.lo}%–${d.hi}%`);
    });

    xlabel(f, 'Opioid claim rate (%)');
}

// sample size modifiers
function renderPosterior() {
    const n = +$('claimsSlider').value;
    const phi = +$('priorSlider').value;
    const w = phi / (phi + n);
    const p = 100 * (w * .1 + (1 - w) * .4);

    setText('claimsValue', integer(n));
    setText('priorValue', integer(phi));

    setText('posteriorNote', `Posterior mean ${pct(p)}; prior weight ${pct(w * 100)}. WILSON NOTE: WE STILL NEED TO CHANGE CHANGE THIS TO A REAL EXAMPLE...`);

    const rows = [
        { name: 'Peer expectation', v: 10, c: '#83a8c3' },
        { name: 'Observed rate', v: 40, c: '#b35b36' },
        { name: 'Posterior mean', v: p, c: '#147f88' }
    ];

    const f = frame('posteriorChart', 560, 210, { top: 8, right: 45, bottom: 38, left: 120 });
    const x = d3.scaleLinear().domain([0, 50]).range([0, f.w]);
    const y = d3.scaleBand().domain(rows.map(d => d.name)).range([0, f.h]).padding(.35);

    axis(f.g, x, 'bottom', 0, f.h, d => d + '%');
    f.g.append('g').attr('class', 'axis').call(d3.axisLeft(y));

    f.g.selectAll('rect')
        .data(rows)
        .enter()
        .append('rect')
        .attr('y', d => y(d.name))
        .attr('width', d => x(d.v))
        .attr('height', y.bandwidth())
        .attr('fill', d => d.c);

    f.g.selectAll('.label')
        .data(rows)
        .enter()
        .append('text')
        .attr('x', d => x(d.v) + 4)
        .attr('y', d => y(d.name) + y.bandwidth() / 2 + 4)
        .attr('font-size', 11)
        .text(d => pct(d.v));
}

extraRenderers.push(renderShrink, renderChange);
extraSetup.push(() => {
    $('claimsSlider').addEventListener('input', renderPosterior);
    $('priorSlider').addEventListener('input', renderPosterior);
    renderExamples();
    renderPosterior();
});

// CHART FUNCTIONS



function render() {
    hideTip();
    renderSummary();
    renderMap();
    renderDetails();
    extraRenderers.forEach(fn => fn());
}

Promise.all([
    d3.json('data/states-10m.json'),
    d3.json('data/counties-10m.json'),
    ...files.map(f => d3.csv(root + f + '.csv', parse))
]).then(([st, co, ...tables]) => {
    files.forEach((f, i) => D[f] = tables[i]);
    D.states = topojson.feature(st, st.objects.states).features;
    D.counties = topojson.feature(co, co.objects.counties).features;

    const lookup = new Map(D.states.map(f => [String(f.id), f.properties.name]));
    D.state.forEach(d => {
        d.state_id = String(d.state_id).padStart(2, '0');
        stateIds[d.state] = d.state_id;
        stateIds[d.state_id] = d.state;
        stateNames[d.state] = lookup.get(d.state_id) || d.state;
    });

    D.counties.forEach(f => {
        countyNames[String(f.id)] = f.properties.name;
    });

    const options = Object.keys(stateNames).sort((a, b) => stateNames[a].localeCompare(stateNames[b]));
    options.forEach(s => {
        const o = document.createElement('option');
        o.value = s;
        o.textContent = stateNames[s];
        $('stateDropdown').append(o);
    });

    $('yearDropdown').addEventListener('change', e => {
        current.year = +e.target.value;
        render();
    });
    $('modelDropdown').addEventListener('change', e => {
        current.model = e.target.value;
        render();
    });
    $('metricDropdown').addEventListener('change', e => {
        current.metric = e.target.value;
        current.county = null;
        render();
    });
    $('stateDropdown').addEventListener('change', e => chooseState(e.target.value));
    $('back').addEventListener('click', () => chooseState('US'));
    $('reset').addEventListener('click', () => {
        current = { year: 2024, model: 'ctx', scope: 'US', metric: 'rate', county: null };
        $('yearDropdown').value = '2024';
        $('modelDropdown').value = 'ctx';
        $('stateDropdown').value = 'US';
        $('metricDropdown').value = 'rate';
        thresholdKey = '';
        render();
    });

    extraSetup.forEach(fn => fn());
    render();
    setText('status', '');
}).catch(e => {
    console.error(e);
    setText('status', 'Could not load the dashboard. Start the local HTTP server from the project root and check the data paths. ' + e.message);
});