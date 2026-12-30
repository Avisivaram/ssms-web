# ssms-web

ssms-web is a browser-based query editor for Microsoft SQL Server, based on SQLPad 7.5.7.

## Features

- Open up to five query tabs, run a full script or a selection, and resume saved drafts after signing in.
- Browse accessible databases, tables, and stored procedures. Open generated SELECT or EXEC scripts without running them.
- View multiple result sets and SQL Server messages. Copy cell ranges, export CSV, or generate Excel workbooks in the browser.
- Import delimited text into a new SQL Server table with a preview before importing.
- Manage database access by user group and review query activity in the admin audit log.

## Run locally on Windows

You need Node.js 20, Yarn Classic 1.22.19 (the commands below use Corepack), and access to a SQL Server instance. Windows Authentication also requires ODBC Driver 17 for SQL Server.

From the repository root, install dependencies and build the client:

```powershell
Push-Location .\client
corepack.cmd yarn@1.22.19 install --frozen-lockfile
corepack.cmd yarn@1.22.19 build
Pop-Location

Push-Location .\server
corepack.cmd yarn@1.22.19 install --frozen-lockfile
Pop-Location

New-Item -ItemType Directory -Path .\server\public -Force | Out-Null
Copy-Item -Path .\client\build\* -Destination .\server\public -Recurse -Force
```

Copy [config-example.env](./config-example.env) to a location outside the repository. Set `SQLPAD_ADMIN` to your admin user ID, `SQLPAD_ADMIN_PASSWORD` to your password, and `SQLPAD_COOKIE_SECRET` to a strong random secret. Set `SQLPAD_IP=127.0.0.1`, `SQLPAD_PORT=3010`, and `SQLPAD_SQLSERVER_ONLY=true` for a local SQL Server-only instance.

Start the app from the repository root, replacing the example config path:

```powershell
Push-Location .\server
node .\server.js --config 'C:\path\to\ssms-web.env'
Pop-Location
```

Open [ssms-web](http://127.0.0.1:3010/queries/new) and sign in with the admin user ID. A fresh instance needs a SQL Server connection before it can run queries. The admin Connections UI is hidden in SQL Server-only mode, so either provision the connection via the API or temporarily disable SQL Server-only mode to add a connection from the UI. For the dedicated Windows Authentication driver, enable SQL Server-only mode and provision the connection via the API.

App storage is separate from your query database. It uses SQLite by default; see the [example configuration](./config-example.env) for SQL Server app storage and database-scoped group grants. This Windows setup does not require Docker.

## Development

See the [project handoff](./AGENTS.md) for the Windows setup, custom behavior, and verification steps. The [upstream developer guide](./DEVELOPER-GUIDE.md) provides general development context; use Node.js 20 for this project.

## Upstream and license

ssms-web is based on the archived [SQLPad](https://github.com/sqlpad/sqlpad) project and is distributed under the [MIT License](./LICENSE.md).
