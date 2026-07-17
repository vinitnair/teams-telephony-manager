# Contributing

Thanks for your interest in improving **Teams Telephony Management**! This is a
community sample, and contributions of all kinds (bug fixes, docs, features, and
ideas) are welcome.

## Ground rules

- **Never commit secrets or tenant-specific values.** Environment URLs, tenant
  names, admin emails, subscription/GUIDs, and connection details must stay as
  placeholders (see the *Configure your environment* table in the
  [README](README.md)). Real values belong in Dataverse environment variables,
  not in source.
- Keep pull requests focused and reasonably small.
- Match the existing code style (TypeScript, functional React components, the
  `src/data/` friendly layer over `src/generated/`).

## Prerequisites

- Node.js 18+ and npm
- [Power Platform CLI](https://learn.microsoft.com/power-platform/developer/cli/introduction)
  (`pac`) for deploying the code app and solution
- A Power Platform environment with Dataverse (to run against a real backend)

## Local development

```bash
npm install
npm run dev      # local dev server
npm run build    # type-check + production build (please ensure this passes)
npm run lint     # ESLint
```

Note: the app uses the Power Apps host handshake (`PowerProvider`), so it renders
fully only when launched through the Power Apps player (`pac code run`). See the
README for details.

## Pull request checklist

1. `npm run build` and `npm run lint` pass.
2. No secrets, tenant names, or environment-specific IDs are introduced.
3. Docs updated if behavior or setup changed.
4. Generated files under `src/generated/` are only changed via
   `pac code add-data-source` (not hand-edited).

## Reporting issues

Open a GitHub issue with clear steps to reproduce, expected vs. actual behavior,
and your environment (OS, Node version, browser). Please redact any tenant or
customer information from logs and screenshots.

## License

By contributing, you agree that your contributions are licensed under the
project's [MIT License](LICENSE).
