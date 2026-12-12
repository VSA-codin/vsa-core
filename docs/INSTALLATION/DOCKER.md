<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Docker

`Dockerfile` and `docker-compose.yml` are in the repository. **They have never been built or run by the author** ([VERIFY.md](../VERIFY.md)). Read them before use; they are short.

## Where Docker comes from

Docker is not part of VSA Core and nothing here installs it. Get it from Docker's own documentation (docs.docker.com, "Install Docker Engine" for Linux, "Docker Desktop" for Windows and macOS) and check it with `docker --version` and `docker compose version`. On Linux, installing it needs `sudo`; running the compose commands below does not, if your user is in the `docker` group (Docker's documentation explains that step and its security cost). Never run VSA Core itself as root.

```bash
docker compose build
docker compose run --rm vsa-core node bin/vsa-idle.js login-qr
docker compose up -d
docker compose exec vsa-core node bin/vsa-idle.js web-token
```

What the compose file sets: the panel is published on `127.0.0.1:8787` only; data in a `/data` volume and the encryption keys in a separate `/keys` volume (so a copy of the data volume is not enough to open it); read-only root, all capabilities dropped, `no-new-privileges`, 768 MB memory. Never mount the Docker socket into it.

The image has no signature and no SBOM of its own yet. The module isolation that needs bubblewrap is not set up inside the container; outside modules stay off.
