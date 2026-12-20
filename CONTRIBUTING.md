# Contributing to Trails for Orca

Start with a short issue describing the user workflow. For sensitive problems follow [SECURITY.md](SECURITY.md). Use fictional data throughout.

1. Fork the repository and make a focused branch. Install Git, Node.js 24 and Orca IDE 1.4.314 or newer.
2. Follow the [development instructions](README.md#development). Generate editor types locally. Keep dependencies under the ignored `.orca/` and `ui/node_modules/` directories.
3. Reproduce the behavior with a test, confirm the failure, then implement the smallest fix. Use injected readers and mock hosts. Tests and render scenarios must not read real conversations or require model services.
4. Run the TypeScript, test, validation and render commands from the README. Inspect any new grants. Rebuild the sidebar and check all five tabs at narrow widths for UI changes.
5. Review `git diff --cached` and your Git author email before committing. Use GitHub’s noreply address if desired. Never commit session IDs from your machine, private project names, tokens, diagnostic captures or personal paths.
6. Explain the behavior, privacy impact and verification in the pull request. Document new data sources, network calls, settings or permissions.

The CI workflow verifies the Linux Orca download before running plugin checks on a hosted runner. Plugin tests and render checks execute code with the runner’s permissions. Do not run untrusted contributions on a workstation containing private session history.

Contributions are licensed under the [MIT license](LICENSE).
