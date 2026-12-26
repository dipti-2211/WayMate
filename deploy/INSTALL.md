# WayMate private server

This package is for a **new Linux server** with Docker Engine and Compose v2, Bash, sha256sum and a public DNS hostname. Keep ports 80 and 443 accessible for HTTPS. The host must allow outbound TLS and the private Docker subnets 172.26.249.0/24 and 172.27.251.0/24 must be unused. Use a host with persistent storage. Free plans can have resource limits and interruptions.

Run the following from the extracted folder. Use an account that can run Docker and owns the folder. The installer downloads images and dependencies, tests the server with temporary data, then asks for the hostname, a privacy contact email and an OpenRouteService key. It checks one walking route using public coordinates in Kolkata. The key stays on the host.

```bash
bash scripts/start_private_host.sh
```

For a test without installing anything on the public network, use `bash scripts/start_private_host.sh --test-only`. This still downloads build dependencies. The test uses no SMS or voice provider.

Once HTTPS succeeds, save an encrypted off-host copy of the generated secrets and backups. Keep the encryption keys separate from the backups. The enrollment code is in `secrets/api.env`. Keep it private and use it only for controlled tests. Registration remains closed. Server SMS, automated calls and web push remain off. A server timer cannot send a SIM message through an unavailable phone.

To inspect service state without exposing settings, run the following from the same directory.

```bash
docker compose -p waymate --env-file secrets/compose.env -f compose.production.yaml ps
```

If the final checks fail, preserve the volumes and secrets. Check DNS, firewall rules and service status. Do not rerun first installation against an existing deployment. Confirm off-site restore, monitoring, contact consent and real device behavior before allowing public users.
