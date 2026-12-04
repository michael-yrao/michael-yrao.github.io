# Free and Pro

Every learner starts on Free, the owner included. Free grades your time and space against what we wrote
and never analyzes your code. Pro analyzes your code, which costs a Claude API call per rep.

A login is on Pro when the Worker's `TIERS` KV namespace holds `pro` under that GitHub login. Nobody is
on Pro yet.

When a feature ships, changes tier or is dropped, its row here changes in the same commit.

## Free

| Feature | Status | Where |
|---|---|---|
| Your stated time and space graded against the written reference, with its itemized why | live | finish panel |
| Large timed cases: a solution too slow for them fails the run | live | practice runner |
| The comfort rating pre-selected from what the page saw | live | finish panel |
| Problems solved elsewhere: import, then recheck reps | live | /start, practice list |

## Pro

| Feature | Status | Turned on by | Revisit when |
|---|---|---|---|
| Claude reads your solution: your code's time and space, and notes beside your code on what your why skipped or mis-costed | built, off | `GRADER_ENABLED` and a `pro` login | the first login moves to Pro: measure the cost per rep |
| The code analyzer checks Claude's reading wherever it can price your code | built, off | with the grader | — |
| "Slower than expected" as a rating fact, from Claude's reading of your code | planned | — | the grader is live |
| Line-by-line cost labels from the analyzer | planned | — | the grader's disagreements with the analyzer are measured |
| Wider analyzer coverage (the loops and recursion it cannot price today) | planned | — | the same |
| The on-site coach (October 2026 build; owner-only) | built, off | `COACH_ENABLED` and Workers Paid | you decide to pay for it |
