# Hamn

A small, vibe-coded web UI to manage, update and monitor docker compose projects.

> [!WARNING]
> A private fun project, not meant for production. Hamn has access to the docker socket and the projects folder, so anyone who gets into it controls the server. Use rootless docker and don't expose the Hamn container to the internet.

## Setup

Hamn runs as a compose project inside your projects folder, so it shows up in its own list.

```sh
mkdir -p /home/me/docker/hamn && cd /home/me/docker/hamn
curl -fsSLO https://raw.githubusercontent.com/bztes/vibes-hamn/main/compose.yaml
curl -fsSL https://raw.githubusercontent.com/bztes/vibes-hamn/main/.env.example -o .env
# adjust PROJECTS_ROOT and ORIGIN in .env
docker compose up -d
```

Open `ORIGIN` (e.g. `http://<server>:3000`) and create the admin account. Hamn only works under that URL: sign-in links point to it, and form submissions from any other URL fail with 403.

Keep port 3000 inside your LAN or VPN, don't forward it from the router.

### Optional: Caddy for your projects

If you want to make projects reachable under a domain, Hamn comes with a Caddy template that routes domains to them and gets https certificates automatically. You don't need it to use Hamn, and you can use your own reverse proxy instead. Requirements: ports 80 and 443 are free and the domain's DNS record points to the server.

1. **New project** → **Caddy reverse proxy**, optionally enter an email for Let's Encrypt, and deploy it.
2. Open a project → **Domains** tab: route a service and its port to a domain (e.g. `app.example.com`) and deploy. This adds the service to the `caddy` network, no published ports needed.

A domain on the `hamn` project makes Hamn itself public, see the warning above. More sites go into `conf/Caddyfile` of the caddy project.

## Configuration

Settings go into `.env` next to `compose.yaml`:

| Variable          | Description                                                                                    |
| ----------------- | ---------------------------------------------------------------------------------------------- |
| `PROJECTS_ROOT`   | **Required.** Absolute path of the folder with the compose projects, e.g. `/home/me/docker`.   |
| `ORIGIN`          | **Required.** The URL Hamn is opened with, e.g. `http://server:3000`.                          |
| `DATA_DIR`        | Host path of Hamn's state (settings and SQLite database). Default `./data`.                    |
| `DOCKER_SOCKET`   | Host path of the docker socket. Set it for rootless docker, e.g. `/run/user/1000/docker.sock`. |
| `BODY_SIZE_LIMIT` | Max. request size, limits file uploads in the Files tab. Default `1G`.                         |

The projects folder is mounted with the same path as on the host, so relative bind mounts in your compose files keep working. Hamn's state (settings and SQLite database) lives in `./data`, or in `DATA_DIR` if set.

## Signing in

There are no passwords. Sign in with a passkey (add one under Account; needs https or `localhost`) or with a sign-in link sent by email (set up the mail server under Settings → Email). Without a mail server, the link is written to Hamn's log instead: `docker compose logs hamn`. After upgrading from a version with passwords, accounts have a placeholder address (`username@localhost`) whose links also go to the log until the address is changed.

## Private images

Log in to a registry under Settings → Registries, e.g. `ghcr.io` with your GitHub user and a token with the `read:packages` scope. Pulls and update checks of that registry then use the login. Hamn runs `docker login` for it, so the credentials end up in `docker/config.json` in the data folder; use it from the terminal with `DOCKER_CONFIG=<data folder>/docker docker compose pull`.

## Updating

Update Hamn from its own project page, or from the terminal:

```sh
cd /home/me/docker/hamn && docker compose pull && docker compose up -d
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[AGPL-3.0-or-later](LICENSE)
