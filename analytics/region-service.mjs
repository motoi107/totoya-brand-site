export const areaService = 'https://ienpcqwouqvnfrqnisoj.supabase.co/functions/v1/totoya-area';

export function describeAreaReport(report) {
  const format = value => value.toLocaleString('ja-JP');
  if (report.measured === 0) return 'この期間に地区集計へ参加したセッションは0件です。';
  if (report.measured === null) return 'この期間に地区集計へ参加したセッションは5件未満です。内訳は非表示です。';
  const counts = new Map(report.counts.map(row => [row.status, row.n]));
  const statuses = [['district', '地区を判定'], ['uncertain', '境界付近・精度不足'], ['outside', '対象地区外']];
  const visible = statuses.filter(([key]) => counts.has(key))
    .map(([key, label]) => label + ' ' + format(counts.get(key)) + '件');
  return ['地区集計に参加 ' + format(report.measured) + ' セッション', ...visible].join(' ／ ') +
    '。少数の内訳や、そこから件数を推定できる区分は非表示です。';
}
