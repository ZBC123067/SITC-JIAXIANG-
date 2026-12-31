# SITC JIAXIANG

**English** · [简体中文](README.zh-CN.md)

SITC JIAXIANG helps shippers check sailing schedules from Shanghai, estimate freight charges, and track bills of lading. Booking teams can review customer instructions, check space on the SITC website, and send locked bookings and their shipping instructions to an authorized iLog organization.

**V18.2.0 · 23 December 2026** · [View sailing schedules](https://zbc123067.github.io/SITC-JIAXIANG-/) · [Release notes](CHANGELOG.md) · [Booking assistant 0.8.49](docs/assistant-parity.md) · [Deployment guide](docs/server-deployment.md)

The release notes and detailed guides are available in Simplified Chinese.

## Choose how to run the project

| Option | How to start | What you can do |
| --- | --- | --- |
| Public website | [GitHub Pages](https://zbc123067.github.io/SITC-JIAXIANG-/) | Browse the bundled schedules and maps. The static site cannot run the Node.js APIs. |
| Local preview | `npm run preview` | Use a local database, a separate SITC sign-in for each e-booking account, the booking assistant, and a preview of iLog settings. The server listens only on the loopback interface. |
| [WeCom booking simulation](docs/booking-dialog.md) | `npm run booking:demo` | Run a bilingual conversation, review, confirmation and simulated booking receipts offline. A separate API and worker support server deployment. |
| Production server | `npm start` | Use PostgreSQL storage, Supabase access controls, authorized SITC queries, and iLog connections. Customer sign-in and actions on the SITC website require separate authorization. |

## Quick start

Install **Node.js 22.17 or later** and npm. On Windows, the local booking assistant uses Microsoft Edge by default. If you already have the source code, run the last two commands from the project root.

```sh
git clone https://github.com/ZBC123067/SITC-JIAXIANG-.git
cd SITC-JIAXIANG-
npm ci
npm run preview
```

Open the [local homepage](http://127.0.0.1:4173/), choose a destination, and select a departure date. The [bundled Shanghai schedule](data/fallback-public.json) comes from the December 2026 workbook and covers departures from **1 December 2026 through 10 January 2027**. If the search returns no sailings, check the date range and the loaded dataset. Administrators publish subsequent schedule and rate updates.

- **Windows launcher** — Extract the server package with dependencies or run `npm ci` in a source checkout. Double-click [启动网站.cmd](启动网站.cmd). The launcher reuses a running server only when both versions match.
- **Existing installations** — Stop the old service, back up the installation and preserve `.env`, `.local-data`, `server/data/agreements-table.json` and `server/data/rates-table.json` or any configured external stores. Update the program files, restart and refresh the page. The separate extension is optional.
- **Local storage** — Preview works without an `.env` file. Back up the entire `.local-data/` directory before upgrading. It contains the database, encryption key, and account sessions. Set `ILOG_PREVIEW_DIR` and `PORT` to isolate a test instance.
- **Preview without sign-in** — Set `SITC_LOCAL_ASSISTANT=0` and run `npm run preview` to disable the local assistant and e-booking sign-in. The Windows launcher requires sign-in to be enabled.

## Common tasks

### Check sailings and rates

The home page opens on published Shanghai sailings. Choose **Live SITC search** to search by origin, destination and departure date. Select a vessel to compare planned and actual calls. The Node service can track up to 100 bills of lading and export the results to a TGL workbook. See the [guide to live searches, maps and multi-origin rates](docs/live-integration.md) for sources and publication rules.

Use the [admin console](http://127.0.0.1:4173/admin.html) to manage schedules, rates, and agreements. The default test mode saves changes in the current browser. In cloud mode, administrators must review and publish drafts before customers can see them.

### Book through SITC

1. Open **e-booking → New booking** or select **One-click booking**. On mobile, open **More** first. Complete SITC verification yourself and confirm your booking region under **My SITC account**.
2. Paste customer instructions or import Excel, Word, text-based PDF, or TXT files. For multiple bookings, split the documents by customer and review each shipment’s ports, departure date, container types and quantities, and attachments.
3. Select **Check SITC space**. The public schedule shows routes. To confirm availability, check both the space status and the standard booking button on the same row of the SITC website. The assistant filters out `No Space` rows. If copied results omit the button status, check the original row before confirming.
4. Select a sailing, review all required fields on the SITC form, then submit. Bookings go straight to SITC without a draft. If the outcome is unclear, check the booking receipt or **My bookings** before trying again.

> **Local preview can perform real actions on the SITC website.** Verify the account, sailing, and shipment details before uploading attachments or submitting a booking. Use test accounts and mock data for development.

### Send booking data to iLog

Select **ILOG** to open the [iLog workspace](http://127.0.0.1:4173/admin-writebacks.html). Enter the official SITC booking number or master bill of lading number to retrieve a locked booking and its matching shipping instructions. Internal request numbers and temporary bill numbers are invalid for this operation.

Check the target organization and client, run the preflight checks, and confirm the shipment. The service retrieves the instructions again, checks for duplicates, and reads back the result. If the status is unclear, check the receipt first.

In preview, use a sample account in [system settings](http://127.0.0.1:4173/admin.html#settings) to save and reload configuration. Preview does not connect to live iLog. **Never enter a real iLog password in preview.** The [iLog guide](docs/assistant-parity.md#ilog-工作台) covers batch processing, changes to shipping instructions, adding charges in Hong Kong, and cargo restrictions.

## Server deployment

For static hosting, see the [GitHub Pages checklist](GITHUB_PAGES_DEPLOY.md). Enterprise integrations require a separate [Node.js service](server/index.mjs). The commands for cloning, starting at boot, and updating are in [Install and update from Git](docs/server-deployment.md#从-git-仓库安装和更新) (Chinese).

1. Prepare a PostgreSQL database and a Supabase project, and run the [cloud setup script](database/cloud.sql) in Supabase. Use the [environment template](.env.example) to configure the database connection, encryption key, public HTTPS origin, and Supabase settings on the server.
2. Set the matching Supabase URL and publishable key in the [frontend configuration](assets/config.js). Keep the database connection string, integration keys, iLog credentials, and local data on the server.
3. Follow the [deployment guide](docs/server-deployment.md) to configure administrator access, account ownership, the SITC integration, and organization permissions. Run `npm ci --omit=dev` and then `npm start`. Serve the website and `/api/` from the same HTTPS origin.

The service runs the [application database script](database/ilog.sql) when it starts. Your deployment must supply the authorized SITC integration service. Production mode disables the local browser assistant.

## Testing and maintenance

| Command | Purpose |
| --- | --- |
| `npm test` | Check schedules, maps, pricing, booking rules, permissions, storage, and iLog workflows. |
| `npm run test:browser` | Test booking, iLog, offline caching, SITC searches, sign-in, maps, tracking and multi-origin rates using isolated browser sessions and mock services. |
| `npm run test:reference` | With access to the private price tables, check every market rate and agreement lane, including XLSX round trips. |
| `node scripts/sync-inline-styles.mjs` | Refresh the homepage’s inline styles after editing `assets/booking.css` or `assets/customer-account.css`. |

Browser tests use Edge on Windows and Chrome on other platforms by default. Set `SITC_TEST_BROWSER` to choose a browser executable. Verify live SITC forms and organization permissions separately in an authorized environment.

- The homepage, admin console, and iLog workspace share [frontend assets](assets/) and [public data](data/). After adding ports or new port pairs, follow the [sea lane generator instructions](scripts/build-sea-lanes.py) and run the tests.
- [Booking through SITC’s website endpoints](docs/sitc-api-booking.md) explains sign-in, the switch back to a browser, current limits, and the first live check.
- The [booking assistant guide](docs/assistant-parity.md) covers splitting bookings, receipts, encrypted backups, and migration. See the [e-booking design](docs/ebooking-design.md) and [pricing and out-of-gauge cargo design](docs/pricing-oog-design.md) for business rules.
- Check the [version file](VERSION.txt) and [release notes](CHANGELOG.md) before publishing. Run the [local deployment check](http://127.0.0.1:4173/deploy-check.html) and review the [offline asset list](service-worker.js).
