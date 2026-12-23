import { href } from "./hooks";

const METHOD = "https://github.com/samnguyen71/transit-reliability/blob/main/pipeline/OBSERVED_TIMES.md";

/** The method in plain words. The full rule is pipeline/OBSERVED_TIMES.md; keep the two in
 * step, and the numbers here with api/transit_api/settings.py and window.py (and, for the
 * planner, csa.py and odds.py). */
export default function About() {
  return (
    <>
      <a className="back" href={href({ name: "home" })}>
        ← All routes
      </a>
      <section className="section">
        <h1 className="title">How it's measured</h1>
        <p>
          Where each bus really was, from Durham Region Transit's live feed, against where the
          schedule said it would be.
        </p>
      </section>
      <section className="section prose">
        <h2>What counts as on time</h2>
        <p>
          <strong>Leaving a timepoint</strong> between 1 minute early and 5 minutes late.
          Timepoints are the stops the schedule gives exact times for, including each trip's
          first stop.
        </p>
        <p>
          <strong>Reaching the last stop</strong> no more than 5 minutes late.
        </p>
        <p>
          Other stops aren't scored. This is a common transit standard; DRT's own may differ.
        </p>
      </section>
      <section className="section prose">
        <h2>Where the times come from</h2>
        <p>
          The live feed is saved every 30 seconds. Each night, a bus's departure is worked out
          from the feed's recorded times, checked against the bus's reported positions. A visit
          neither can place is left out, not guessed.
        </p>
        <p>New results take about two days to appear.</p>
      </section>
      <section className="section prose">
        <h2>What the percentages cover</h2>
        <p>
          The latest 28 days of results: visits on time, out of visits observed. Cancelled trips
          and skipped stops weren't observed, so they don't count as late.
        </p>
        <p>
          A day with under 75% of its visits observed is left out, as when DRT's feed was down on
          15–17 November 2026. Weekends include holidays that run weekend service.
        </p>
        <p>
          On the map, each route is colored by how its percentage compares with the whole
          network's.
        </p>
      </section>
      <section className="section prose">
        <h2>Planning a trip</h2>
        <p>
          <a href={href({ name: "plan" })}>The planner</a> finds ways to get from one stop to
          another by a time, on the schedule. A change takes at least 2 minutes, and walks between
          stops up to 400 m apart count, in a straight line at 1 m/s.
        </p>
        <p>
          Each way is then replayed on the past days its buses ran, with the times they were
          observed: you get to the first stop 2 minutes before the bus is due, and every bus after
          that has to leave after you reach its stop. A day counts as made it if you got there by
          the time asked. A late arrival, a missed change, a bus that left early or a cancelled trip
          counts against it. Days the feed didn't see a time the replay needs are left out.
        </p>
        <p>
          The latest way to leave comes first. The list stops at the first way that made it on at
          least 90% of 5 or more days, or after 4. These are counts of past days, not a forecast,
          and the planner doesn't yet prefer fewer changes.
        </p>
      </section>
      <section className="section prose">
        <p>
          <a href={METHOD}>The full method, with its edge cases</a>
        </p>
      </section>
    </>
  );
}
