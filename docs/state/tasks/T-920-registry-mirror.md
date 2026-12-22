# T-920: CI's database images and image build no longer depend on the hosted runners' Docker Hub login

- Status: in review. Pull request opened on 16 December 2026.
- Impact: 4. Effort: under an hour. Dependencies: none.
- Source: from 16 December 2026, between about 19:30 and 20:25 UTC, every Docker Hub pull on GitHub's hosted runners failed. The runners log in to Docker Hub with an account of their own, and that login was refused ("failed to fetch oauth token ... 401 Unauthorized: incorrect username or password"; later "429 Too Many Requests: too many failed login attempts"), on every runner image and in every region reported. The public report is actions/runner-images#15549. The repository's own workflow has no login step. Every job that starts the postgres service, and the API image build, failed, so the default branch's run on 4fa28b0c9 (49895480913) was red for this alone and nothing could deploy.

## What the pull request changes

- `.github/workflows/ci.yml`, the two postgres services (the database gates and the API suites): `postgres:16` becomes `mirror.gcr.io/library/postgres:16@sha256:a58e0deb74f7f4e9241cabc21dc18b9ba9d1e6d311fe099edbfd52fc8692c811`. That is Google's public mirror of Docker Hub, named by digest, so it can serve only those bytes. On 16 December 2026 Docker Hub's own postgres:16 index had exactly this digest, and so did the mirror's. A service is pulled before any step runs, so only its image name can change how it is pulled.
- `.github/workflows/ci.yml`, the API image job: `docker logout` before `docker build`, so the Dockerfile's syntax line and base images are pulled anonymously instead of with the refused login.
- The Dockerfile does not change, so production images are built as before. No secret and no login of the repository's are added.

## Follow-ups

- Remove the `docker logout` once the runners' own login works again.
- Refresh the postgres digest from Docker Hub's postgres:16 on a schedule, so the gates keep testing against current patch releases.
- If anonymous pulls from shared runner addresses meet Docker Hub's rate limit, give the image build a registry mirror for docker.io (mirror.gcr.io) in BuildKit's configuration instead of the logout.

## Checked

- Docker Hub's postgres:16 index, read anonymously, and the mirror's both answer with digest sha256:a58e0deb74f7f4e9241cabc21dc18b9ba9d1e6d311fe099edbfd52fc8692c811.
- The edited workflow parses; both services name the digest, and in the image job `docker logout` comes before `docker build`.
- The pull request's own run is the proof: the database gates, the four API suites and the API image job.
