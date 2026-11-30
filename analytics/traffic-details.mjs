const endpoint = 'https://ienpcqwouqvnfrqnisoj.supabase.co/functions/v1/totoya-traffic/report';
const fields = ['referrerHost', 'utmSource', 'utmMedium', 'utmCampaign'];
const fieldTitles = ['参照元ドメイン', 'UTM ソース', 'UTM メディア', 'UTM キャンペーン'];
const weekdays = ['日', '月', '火', '水', '木', '金', '土'];
const number = new Intl.NumberFormat('ja-JP');
const date = /^\d{4}-\d{2}-\d{2}$/;
const count = n => Number.isSafeInteger(n) && n >= 0;

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

export function validReport(report) {
  return report?.period?.timeZone === 'Pacific/Honolulu' &&
    date.test(report.period.from) && date.test(report.period.to) && report.period.from <= report.period.to &&
    date.test(report.coverageStart) && date.test(report.coverageCutover) && count(report.summary?.sessions) &&
    Array.isArray(report.domains) && report.domains.every(row => row && typeof row.referrerHost === 'string' && count(row.sessions)) &&
    Array.isArray(report.utmSources) && report.utmSources.every(row => row && typeof row.utmSource === 'string' && count(row.sessions)) &&
    Array.isArray(report.sources) && report.sources.every(row =>
      row && fields.every(field => typeof row[field] === 'string') && count(row.sessions)) &&
    Array.isArray(report.timeSlots) && report.timeSlots.every(row =>
      row && count(row.weekday) && row.weekday < 7 && count(row.hour) && row.hour < 24 && count(row.sessions));
}

export function sourceView(sources, field, filter) {
  const term = filter.trim().normalize('NFKC').toLocaleLowerCase();
  const groups = new Map();
  for (const row of sources) {
    if (term && !fields.some(key => row[key].normalize('NFKC').toLocaleLowerCase().includes(term))) continue;
    const values = field === 'all' ? fields.map(key => row[key]) : [row[field]];
    const key = JSON.stringify(values);
    if (groups.has(key)) groups.get(key).sessions += row.sessions;
    else groups.set(key, {values, sessions: row.sessions});
  }
  return [...groups.values()].sort((a, b) =>
    b.sessions - a.sessions || a.values.join(' ').localeCompare(b.values.join(' '), 'ja'));
}

function addHeading(row, text, scope) {
  const cell = node('th', text);
  cell.scope = scope;
  row.append(cell);
}

function showSources(panel, report) {
  const controls = node('div', undefined, 'area-filters');
  const groupLabel = node('label', '表示する内訳');
  const group = node('select');
  for (const key of ['referrerHost', 'all', ...fields.slice(1)]) {
    const option = node('option', key === 'all' ? 'ドメインと UTM の組み合わせ' : fieldTitles[fields.indexOf(key)]);
    option.value = key;
    group.append(option);
  }
  groupLabel.append(group);
  const searchLabel = node('label');
  const searchPrompt = node('span');
  searchLabel.append(searchPrompt);
  const search = node('input');
  search.type = 'search';
  searchLabel.append(search);
  controls.append(groupLabel, searchLabel);
  const coverage = node('p', '', 'definition');
  const results = node('div');
  panel.append(controls, coverage, results);

  function draw() {
    const field = group.value;
    const domains = field === 'referrerHost';
    const tags = field === 'utmSource';
    const independent = domains || tags;
    searchPrompt.textContent = domains ? '参照元ドメインを絞り込み' : tags ? 'UTM ソースを絞り込み' : 'ドメイン・UTM を絞り込み';
    const sources = domains ? report.domains : tags ? report.utmSources : report.sources;
    const published = sources.reduce((n, row) => n + row.sessions, 0);
    const limits = domains ? '主要サービスと参照ドメイン未取得は1件から、ほかのドメインは5件から、上位500件まで表示。'
      : tags ? 'UTM ソースが設定された訪問のうち、既知のサービスは1件から、ほかは5件から、上位500件まで表示。'
      : '同じドメインと UTM の組み合わせが5件以上の上位500組を対象に集計。';
    const omitted = tags ? 'UTM ソース未設定または非表示' : '公開基準・件数上限により非表示';
    coverage.textContent = limits + '公開内訳 ' + number.format(published) + ' セッション、' + omitted + ' ' + number.format(report.summary.sessions - published) + ' セッション。';
    const term = search.value.trim().normalize('NFKC').toLowerCase();
    const rows = independent ? sources.filter(row => row[field].normalize('NFKC').toLowerCase().includes(term))
      .map(row => ({values: [row[field]], sessions: row.sessions})).sort((a, b) => b.sessions - a.sessions)
      : sourceView(sources, field, search.value);
    const headers = group.value === 'all' ? fieldTitles : [fieldTitles[fields.indexOf(group.value)]];
    results.replaceChildren();
    if (!rows.length) {
      results.append(node('p', '条件に合う公開内訳はありません。', 'empty'));
      return;
    }
    const wrap = node('div', undefined, 'traffic-scroll'), table = node('table');
    const header = table.createTHead().insertRow();
    for (const title of [...headers, 'セッション']) addHeading(header, title, 'col');
    const body = table.createTBody();
    const more = node('button', 'さらに50件を表示', 'refresh');
    more.type = 'button';
    let shown = 0;
    function appendRows() {
      const end = Math.min(shown + 50, rows.length);
      while (shown < end) {
        const entry = rows[shown++], row = body.insertRow();
        entry.values.forEach((value, i) => {
          const isHost = (group.value === 'all' && i === 0) || group.value === 'referrerHost';
          const label = value || (isHost ? '参照ドメイン未取得' : '未設定');
          if (i === 0) addHeading(row, label, 'row');
          else row.append(node('td', label));
        });
        row.append(node('td', number.format(entry.sessions)));
      }
      more.hidden = shown >= rows.length;
    }
    more.addEventListener('click', appendRows);
    appendRows();
    wrap.append(table);
    results.append(wrap, more);
  }
  group.addEventListener('change', draw);
  search.addEventListener('input', draw);
  draw();
}

function showHours(panel, report) {
  const hours = Array.from({length: 7}, () => Array(24).fill(0));
  for (const {weekday, hour, sessions} of report.timeSlots) hours[weekday][hour] += sessions;
  const max = Math.max(...hours.flat());
  function peak(totals, labels) {
    const largest = Math.max(...totals);
    const winners = labels.filter((_, i) => totals[i] === largest);
    return (winners.length === labels.length ? 'すべて同率'
      : winners.join('・') + (winners.length > 1 ? '（同率）' : '')) + '　' + number.format(largest) + '件';
  }
  const byHour = hours[0].map((_, hour) => hours.reduce((sum, row) => sum + row[hour], 0));
  const byDay = hours.map(slots => slots.reduce((sum, v) => sum + v, 0));
  if (max > 0) {
    const hourLabels = byHour.map((_, hour) => hour + '時台');
    panel.append(node('p', '最多の時間帯　' + peak(byHour, hourLabels) + ' ／ 最多の曜日　' + peak(byDay, weekdays.map(day => day + '曜')), 'traffic-peaks'));
  }
  const wrap = node('div', undefined, 'traffic-scroll');
  wrap.tabIndex = 0;
  wrap.setAttribute('role', 'region');
  wrap.setAttribute('aria-label', '曜日別・1時間別セッション数。横にスクロールできます。');
  const table = node('table', undefined, 'traffic-hours');
  const row = table.createTHead().insertRow();
  addHeading(row, '曜日', 'col');
  for (let hour = 0; hour < 24; hour++) addHeading(row, hour + '時', 'col');
  const body = table.createTBody();
  for (const [weekday, slots] of hours.entries()) {
    const tr = body.insertRow();
    addHeading(tr, weekdays[weekday], 'row');
    for (const [hour, sessions] of slots.entries()) {
      const cell = node('td', number.format(sessions));
      cell.title = weekdays[weekday] + '曜 ' + hour + '時台　' + number.format(sessions) + ' セッション';
      if (sessions > 0) cell.dataset.level = String(Math.ceil(sessions / max * 4));
      tr.append(cell);
    }
  }
  wrap.append(table);
  panel.append(wrap);
}

function section(id, heading, description) {
  const panel = node('section', undefined, 'panel area-panel');
  const title = node('h2', heading);
  title.id = id;
  panel.setAttribute('aria-labelledby', id);
  panel.append(title, node('p', description, 'definition'));
  const status = node('p', '', 'definition');
  status.setAttribute('role', 'status');
  const body = node('div');
  panel.append(status, body);
  return {panel, status, body};
}

function install(root) {
  const source = section('traffic-source-heading', '流入元の詳細', '参照サイトとリンクに設定された UTM を確認できます。「参照ドメイン未取得」には直接入力やアプリからの訪問、UTM 付きリンクも含まれます。表示する内訳を切り替えると、広告や SNS の UTM を確認できます。');
  const timing = section('traffic-time-heading', '訪問が始まった曜日・時間帯', '期間中に始まったセッションを、最初のページを開いた曜日・時間帯に1回ずつ集計します。地区計測への参加は問いません。時刻はハワイ時間です。');
  root.append(source.panel, timing.panel);
  let active;
  async function refresh() {
    active?.abort();
    const controller = new AbortController();
    active = controller;
    const timer = setTimeout(() => controller.abort(), 10000);
    const period = document.querySelector('[data-period][aria-pressed="true"]')?.dataset.period || '7';
    for (const part of [source, timing]) {
      part.body.replaceChildren();
      part.status.textContent = '取得中…';
    }
    try {
      const response = await fetch(endpoint + '?period=' + encodeURIComponent(period), {
        credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: controller.signal
      });
      if (!response.ok) throw Error('HTTP');
      const report = await response.json();
      if (!validReport(report)) throw Error('response');
      if (active !== controller) return;
      const range = report.period.from + ' ～ ' + report.period.to + '（HST）';
      const coverage = report.coverageStart < report.coverageCutover
        ? '保存済みデータを ' + report.coverageStart + ' から集計し、' + report.coverageCutover + ' に新しい計測に切り替えました。'
        : '詳細データの対象は ' + report.coverageStart + '（HST）からです。';
      const status = range + ' ／ ' + number.format(report.summary.sessions) + ' セッション。' + coverage;
      for (const part of [source, timing]) part.status.textContent = report.period.to < report.coverageStart
        ? 'この期間は詳細計測の開始前です。' + coverage : status;
      if (!report.summary.sessions) return;
      showSources(source.body, report);
      showHours(timing.body, report);
    } catch {
      if (active === controller) {
        for (const part of [source, timing]) part.status.textContent = '詳細集計を取得できませんでした。「更新」で再取得できます。';
      }
    } finally {
      clearTimeout(timer);
    }
  }
  document.querySelectorAll('[data-period],#refresh').forEach(button =>
    button.addEventListener('click', () => queueMicrotask(refresh)));
  refresh();
}

const root = typeof document === 'undefined' ? null : document.getElementById('traffic-details');
if (root) install(root);
