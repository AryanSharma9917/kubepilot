# Local rollout triage profile

The fixture Compose demo remains the default. The staging values are for a
disposable local Kubernetes cluster and fail closed until identity, PostgreSQL,
and namespace settings are supplied. They are not a production deployment.

Build the API image with the Kubernetes client and record its image ID:

```bash
docker build --build-arg 'KUBEPILOT_INSTALL_SPEC=.[kubernetes]' \
  -t kubepilot-triage-local:phase01 .
docker image inspect kubepilot-triage-local:phase01 --format '{{.Id}}'
```

Set the staging image repository and tag to this local image when rendering the
chart. Build and load `web/Dockerfile` as a separate local image for the web
Deployment. For kind, load both exact images with `kind load docker-image`. The
chart's `values-staging.yaml` contains placeholder images, host, TLS secret,
and API service address; replace them in a local override before installation.
The local test topology uses one ingress controller with `/` routed to the web
Service, `/api/v1` to the API Service, and `/dex` to a separate disposable Dex
Service. The Dex ingress and identities are test infrastructure, not installed
by this chart. Give the browser, API, and Dex issuer the same locally reachable
origin. A localhost-only ingress controller port forward can provide that origin
for a disposable kind rehearsal.

Create `kubepilot-api-secrets` in the API namespace with `database-url`,
`oidc-issuer`, `oidc-audience`, and `oidc-jwks-url`. Use a local synthetic issuer
for tests; an approved identity provider needs its own authorization and
network review. Point `oidc-issuer` at the exact browser-visible `/dex` issuer
and `oidc-jwks-url` at its in-cluster keys endpoint. Configure a public OIDC
client for authorization code with PKCE and a redirect URI at the browser origin.
The `operator` role grants the configured read-only API actions. A test `viewer`
role can be limited to cluster health for saved-report denial checks.
The API rejects absent OIDC, namespace, action, database, or in-cluster settings.
Chat is disabled in this profile until its namespace scope is enforced. Pod
logs are not collected by the in-cluster adapter. The web client keeps the ID
token in module memory only. A one-use PKCE verifier and state are held in
`sessionStorage` until redirect and then removed. Sign-out clears the in-memory
token and reloads the page; a later visit requires another sign-in. Credentials
and tokens do not belong in fixture files, persistent browser storage, or logs.
In the merged UI, sign in, use **Overview → Workloads** to investigate
`payments/checkout`, then select **Create incident report**. **Incidents** loads
the saved snapshot and its Markdown download. The report URL contains its saved ID;
after an API restart and another sign-in, opening that URL loads the same artifact.
A viewer without report permission sees an access denial, and sign-out ends browser
access to the report.
The ingress routes `/api/v1` to the authenticated API and `/` to the web UI;
liveness and readiness remain separate probes inside the cluster.

The API NetworkPolicy selects the API Pods for ingress and egress. It allows
API ingress from the ingress controller namespace and Pod labels on port 8000,
and egress to cluster DNS, the Kubernetes API, PostgreSQL, and the local issuer.
The web policy allows ingress from the ingress controller on port 3000. Test
these selectors against the actual CNI: a rendered policy alone does not prove
enforcement. The disposable kind rehearsal used Calico v3.33.1. Its local
override allowed the kind control-plane endpoint on 6443 in addition to the
Kubernetes Service IP on 443. API-to-PostgreSQL and API-to-Dex Service paths
worked; an outside-namespace Pod timed out to both the API Service and Pod IP.
Use the cluster's actual Service and endpoint addresses when preparing the
local override. A long-lived disposable cluster may need its Calico, kube-proxy,
and ingress controller Pods restarted to refresh projected Kubernetes tokens.

Check the rendered manifests and effective identity before opening the API:

```bash
helm template triage helm/kubepilot -f helm/kubepilot/values-staging.yaml \
  --namespace triage
kubectl auth can-i get pods --subresource=log -n payments \
  --as=system:serviceaccount:triage:triage-kubepilot
kubectl auth can-i get deployments -n payments \
  --as=system:serviceaccount:triage:triage-kubepilot
```

For a disposable PostgreSQL instance, use `pg_dump -Fc -U kubepilot` to create
a custom-format backup, copy it outside the container, create a separate empty
database, and run `pg_restore --no-owner --no-acl -U kubepilot` into that
database. Compare the report count and sorted report IDs before using the
restored copy. The local rehearsal restored two synthetic reports with matching
IDs; it did not exercise customer data or retention deletion. Keep both
databases until the comparison succeeds. For rollback, use Helm's recorded
revision and verify `/readyz` and the exact image identity. A disposable kind
rehearsal upgraded to two API replicas and rolled back to one ready replica on
the original local image.

Audit records retain only the newest `KUBEPILOT_AUDIT_RETENTION_EVENTS` rows in
PostgreSQL. The local incident report store currently has no automatic database
retention or deletion endpoint; operators must define retention before a
customer pilot. Fixture data and local synthetic identities are required for
all checks here.
