# F217 — A red security run stops the deploy

## Why
The fleet security gate (`.github/workflows/security.yml`, written by cardmem) runs on every push, but today a deploy here does not wait for it: a commit with a known-vulnerable dependency, a SAST finding or an unsafe workflow ships anyway. Owner, 20 Nov 2026: «Intet skal ud af huset der ikke er hermetisk lukket». cardmem's own deploy has carried this gate since 6 Dec 2026 and it is proven live there.

Measured 6 Dec 2026 (origin default branch): these workflows deploy or publish on push/release without waiting for security: `.github/workflows/deploy.yml`, `.github/workflows/publish.yml`.

## The change — exact
1. Add this job to each workflow above (top level under `jobs:`):

```yaml
  security-gate:
    # Push only: on a pull_request github.sha is the merge commit, which no security run carries,
    # so the gate would wait 35 min and go red on every PR (Dependabot included).
    if: github.event_name == 'push'
    runs-on: ubuntu-latest
    timeout-minutes: 40
    permissions:
      actions: read
    steps:
      - name: Wait for this commit's security run to be green
        env:
          GH_TOKEN: ${{ github.token }}
          REPO: ${{ github.repository }}
          SHA: ${{ github.sha }}
        run: |
          for i in $(seq 1 70); do
            r=$(gh api "repos/$REPO/actions/workflows/security.yml/runs?head_sha=$SHA&per_page=20" \
                 --jq '.workflow_runs | sort_by(.created_at) | last | "\(.status) \(.conclusion)"' || echo "error")
            case "$r" in
              "completed success") echo "security run is green"; exit 0 ;;
              completed*) echo "security run finished «$r» — not deploying"; exit 1 ;;
            esac
            echo "waiting: ${r:-no run yet}"; sleep 30
          done
          echo "the security run did not finish within 35 min — not deploying"; exit 1
```

2. Add `security-gate` to the `needs:` of the job that deploys or publishes, e.g. `needs: [test, security-gate]` (or `needs: [security-gate]` if it had none).

It does not run the security checks a second time — it waits for THIS commit's own `security` run and passes only on `completed success`. Anything else (failure, cancelled, timed out, no run within 35 min) stops the deploy. The step is safe under GitHub's `bash -e`: every non-zero exit is caught.

## Notes
- The `if: github.event_name == 'push'` line is required when the workflow also runs on `pull_request`: there `github.sha` is the merge commit, no security run carries it, and the gate would wait 35 min and fail every PR. The deploy job is push-only, so nothing it guards is lost.
- If the deploy job only runs on `workflow_dispatch`, gate it anyway — a manual deploy must not ship a red commit either.
- A repo whose security run is red today will stop deploying until it is green or the finding is acked in `.github/security-ack.json` (reason + expiry). Fix the findings first (the repo's «Security gate baseline» card), then add the gate.
