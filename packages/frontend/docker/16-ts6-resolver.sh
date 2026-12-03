#!/bin/sh
# Run by the nginx image's entrypoint before nginx starts (/docker-entrypoint.d).
#
# nginx looks the backend up through the DNS server written here, again and
# again while it runs, instead of only once at start (see Dockerfile.frontend).
# Without that, a backend container that is recreated with a new IP is answered
# with 502 until the frontend container is restarted too.
#
# The DNS server comes from /etc/resolv.conf: in a Docker network created by
# Compose (also macvlan/ipvlan) that is Docker's own DNS on 127.0.0.11, under
# Podman or Kubernetes it is theirs. NGINX_RESOLVER overrides it (one or more
# IP addresses, space-separated; IPv6 in brackets), NGINX_RESOLVER_VALID how long
# an answer is kept (default 10s).
set -eu

out=/tmp/nginx-resolver.conf
servers="${NGINX_RESOLVER:-}"

if [ -z "$servers" ]; then
  servers=$(awk '$1 == "nameserver" { if ($2 ~ ":") printf "[%s] ", $2; else printf "%s ", $2 }' /etc/resolv.conf 2>/dev/null || true)
  servers="${servers% }"
fi

if [ -z "$servers" ]; then
  servers=127.0.0.11
  echo "$0: warning: no nameserver in /etc/resolv.conf, using Docker's DNS $servers (set NGINX_RESOLVER to change it)"
fi

printf 'resolver %s valid=%s;\nresolver_timeout 5s;\n' "$servers" "${NGINX_RESOLVER_VALID:-10s}" > "$out"
echo "$0: backend is looked up through $servers"
