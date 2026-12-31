# The chart

`apply_chart.py` makes these edits. `--api` takes the end of each deployment's `impl` label. Name first
the API on which the initialization Job registers the metrics listener.

| Part | Change |
|---|---|
| `values.yaml` | `security.authorization`: `mode` (`off`), `administratorRole`, and empty overrides of what the Canvas says about the identity provider |
| `_authorization.tpl` | Checks the mode, and gives the environment variables |
| API deployments | `AUTHORIZATION_*`, `INTERNAL_LISTENER_URL` on the first, and a probe on `/healthz` |
| `_component-client.tpl`, `security.componentClient` | The Canvas's ConfigMap about the identity provider and the credentials of the component's own client, mounted in the named APIs, in others that call other components, and in the TMF672 API |
| TMF672 deployment | `AUTHORIZATION_*`, and a probe on `/healthz`. The named APIs call its normal port, 8080, with the caller's token |
| Services | `NodePort` becomes `ClusterIP` with `enforce`, because a NodePort goes around the gateway |
| Initialization Jobs | Left out with `enforce`, because they send no token. The Component declares their roles in `componentRole` |

## By hand, after the script

- **TMF672 image.** `permissionspec.image` must be a build that checks tokens: `tmforumodacanvas/permissionspecapi:1.0.5`,
  or a build of the same source or later from the organization that the chart uses. An older image
  has no `/healthz`, so the pod does not start.
- **Identity operator.** The Canvas's TMFOP003 operator writes the ConfigMap `<release name>-<component name>-identity`.
  On a Canvas whose operator does not, set the overrides (`docs/identity-provider.md`). Without either, tokens get a 503.
- **Credentials operator.** The Canvas's TMFOP004 operator, which has its own chart, writes the Secret
  `<release name>-<component name>-secret`. Without it registered listeners receive no events.
- **Images and versions.** Raise the version of each changed API image in `dockerbuild-config.yaml`, in
  `image` and in `versionLabel`, and the version in `Chart.yaml`. The API images must be published before
  the chart is installed, because the older ones have no `/healthz`.
- **Other Jobs.** A Job that calls an API, for example to load data, has no token with `enforce`. Leave it
  out, or run it before.
- **An existing `componentRole`.** Add the Canvas role and the administrator role to it for `enforce`, and keep the others.
- **MCP server.** It must pass on the caller's token (`source.md`).
- **README.** Copy the sections "Role-based access" and "What is not protected yet" from
  `charts/ServiceCatalogManagement/README.md`, and the rules from `source/ServiceCatalogManagement/README.md`.
  Change the resources, and list the APIs that check no token.
- **Architecture diagram**, if the component has one.

## Check

```bash
for mode in off log enforce; do
  helm lint charts/<C> --set security.authorization.mode=$mode
done
```

Compare `helm template` before and after with the defaults: only the startup probes, and what you
changed by hand, may differ. `log` or `enforce` with `permissionspec.enabled=false` must fail. Nothing
that the chart renders may name an identity provider's product.

## What stays unprotected

Tell the user, and write it in the README. `enforce` alone is not enough where callers inside the cluster are not trusted:

- MongoDB has no password, so anything in the cluster can read it, the permission sets included.
- Anyone who can reach the TMF672 API can register a listener, because the Canvas does so without a
  token. Listeners learn which role changed, and not what it may do.
- Every API of the component that was not named.
