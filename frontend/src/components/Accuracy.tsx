import type { Report } from '../lib/data'
import { longDate } from '../lib/format'

const half = (w: number) => `±${((w / 2) * 100).toFixed(1)}%`
const in100 = (v: number) => Math.round(v * 100)
const of10 = (v: number) => Math.round(v * 10)

// Ten price tags: filled when the real price landed inside the range.
function OutOf10({ n }: { n: number }) {
  return (
    <svg className="of10" viewBox="0 0 200 24" aria-hidden="true">
      {Array.from({ length: 10 }, (_, i) => (
        <rect key={i} x={i * 20 + 2} y={2} width={16} height={20} rx={3} className={i < n ? 'on' : 'off'} />
      ))}
    </svg>
  )
}

export default function Accuracy({ r }: { r: Report }) {
  const h = r.by_horizon, rule = r.simple_rule
  const rows = ['1', '5', '10', '20', '30', '60'].filter(k => h[k] && rule.by_horizon[k])
  const better = r.range_score < rule.range_score
  const close = Math.abs(1 - r.range_score / rule.range_score) < 0.01
  const flatMiddle = Math.abs(r.model_error - r.no_change_error) < 1e-6
  return (
    <section className="acc" id="accuracy" aria-labelledby="acc-h">
      <h2 id="acc-h">How often it is right</h2>
      <p className="lede">
        We hid the most recent months from the model, then asked it for {r.forecasts.toLocaleString('en')} forecasts across {r.companies.toLocaleString('en')} companies
        made between {longDate(r.origins[0])} and {longDate(r.origins[1])}, and checked every one against what really happened.
      </p>

      <div className="acc-grid">
        <div className="acc-item">
          <OutOf10 n={of10(r.inside_range)} />
          <p className="acc-big">{of10(r.inside_range)} in 10</p>
          <p>The real price ended up inside the shaded range {in100(r.inside_range)} times in 100. The range is built to hold 80 times in 100{r.inside_range > .85 ? ', so on these months it was a little too careful' : r.inside_range < .75 ? ', so on these months it was too narrow' : ''}.</p>
        </div>
        <div className="acc-item">
          <p className="acc-big">{half(h['5'].range_width)} to {half(h['60'].range_width)}</p>
          <p>A typical stock’s range a week ahead, and 60 trading days ahead. It widens with time because more can happen.</p>
        </div>
        <div className="acc-item">
          <p className="acc-big">{better && !close ? 'A little better' : better || close ? 'About the same' : 'A little worse'}</p>
          <p>
            {better && !close ? 'Than' : better || close ? 'As' : 'Than'} a simple rule that sizes the range from the stock’s recent ups and downs: it held {in100(r.inside_range)} times in 100 against
            the rule’s {in100(rule.inside_range)}, with a range {Math.abs(r.range_width / rule.range_width - 1) < .03 ? 'about as wide' : r.range_width > rule.range_width ? `${Math.round((r.range_width / rule.range_width - 1) * 100)}% wider` : `${Math.round((1 - r.range_width / rule.range_width) * 100)}% narrower`}. Counting both, its score is {Math.round(Math.abs(1 - r.range_score / rule.range_score) * 100) || 'under 1'}% {better ? 'better' : 'worse'}.
          </p>
        </div>
      </div>

      {flatMiddle && (
        <p className="acc-honest">
          <strong>What it cannot do:</strong> say whether a stock will go up or down. On the test months no middle line beat simply guessing
          “no change”, so the middle line is the last closing price and the model’s work goes into how wide the range should be.
        </p>
      )}

      {!flatMiddle && r.model_error >= r.no_change_error && (
        <p className="acc-honest">
          <strong>What it cannot do:</strong> say whether a stock will go up or down. On the test months the middle line missed the
          real price by {(r.model_error * 100).toFixed(1)}% on average; simply guessing “no change” missed by {(r.no_change_error * 100).toFixed(1)}%. Use the range, not the line.
        </p>
      )}

      <div className="acc-table" role="region" aria-label="Results by how far ahead" tabIndex={0}>
        <table>
          <caption>By how far ahead the forecast looks</caption>
          <thead>
            <tr>
              <th scope="col">Days ahead</th>
              <th scope="col">Inside TrendLens range</th><th scope="col">Range width</th>
              <th scope="col">Inside simple rule</th><th scope="col">Rule width</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(k => (
              <tr key={k}>
                <th scope="row">{k}</th>
                <td>{in100(h[k].inside_range)} in 100</td>
                <td>{half(h[k].range_width)}</td>
                <td>{in100(rule.by_horizon[k].inside_range)} in 100</td>
                <td>{half(rule.by_horizon[k].range_width)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="fine">
        Forecasts made from {longDate(r.origins[0])} to {longDate(r.origins[1])}, each checked over the next 60 trading days. Widths are for the
        middle company. The simple rule is today’s price plus or minus 1.28 times recent daily volatility times the square root of the days ahead,
        stretched on the same validation months as the model.
      </p>
    </section>
  )
}
