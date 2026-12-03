# Solution package

This folder contains the exported **unmanaged** Dataverse solution for the
Telephony Manager app, for easy deployment into a new environment.

| File | Solution unique name | Version | Type |
| --- | --- | --- | --- |
| `TeamsTelephonyManagerSolution_unmanaged.zip` | `TeamsTelephonyManagerSolution` | 2.0.1.1 | Unmanaged |

> Contains six cloud flows, ten tables, the security role and the built code app. The app inside the package carries the
> generic sample branding; rebuild and push the source in this repo to use your own. Update the runbooks in
> [../runbooks/](../runbooks/README.md) together with the solution. Re-export after schema changes, see "Re-exporting" below.

> **Environment-agnostic:** the package ships environment-variable
> *definitions* only. The source environment's *values* (Dataverse URL,
> admin/sender email, SharePoint site, Azure subscription, etc.) are stripped
> from the zip, so importing never overwrites the target's values. Set the
> values in the target after import (see [../docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md) §4).

## Import

### Power Platform CLI

```powershell
# Authenticate / select the target environment first
pac auth create --environment <ENVIRONMENT_URL>

# Import the unmanaged solution
pac solution import --path ".\solution\TeamsTelephonyManagerSolution_unmanaged.zip" --publish-changes
```

### Maker portal

1. Go to <https://make.powerapps.com> and select the target environment.
2. **Solutions** → **Import solution** → **Browse** → pick
   `TeamsTelephonyManagerSolution_unmanaged.zip`.
3. **Next** → **Import**, then **Publish all customizations**.

## After import

The solution carries the Dataverse tables, the security role, and related
components. You still need the environment-specific runtime pieces:

1. **Code app**: push the front end: `pac code push`.
2. **Cloud flows / connections**: re-create or turn on the connection
   references the flows use (Dataverse, Teams, SharePoint, Azure Automation).
3. **Azure Automation runbooks**: deploy the 8 PowerShell 7.2 runbooks from
   [`../runbooks/`](../runbooks/) and wire them to the flows
   (see [../docs/AZURE-AUTOMATION.md](../docs/AZURE-AUTOMATION.md)).
4. **Security role**: privilege GUIDs differ per environment, so re-grant with
   the script rather than relying on the imported role:
   `pwsh ./scripts/dv-security-role.ps1 -Step create` then `-Step prune`
   (see [../docs/SECURITY-ROLE.md](../docs/SECURITY-ROLE.md)).
5. Assign the **Telephony Team User** role to users and share the app.

## Re-exporting

Use the helper script, it exports the unmanaged solution **and** strips the
environment-variable values so the zip stays environment-agnostic:

```powershell
pwsh ./scripts/export-solution-clean.ps1
```

To strip values from an already-exported zip without re-exporting, add
`-SkipExport`. The raw `pac solution export` command bakes the source
environment's values into the package, so prefer the script.
