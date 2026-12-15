# Dev tunnels

An acorn plugin that lets you open an app running on one Node from a browser on another machine, under
the app's real host names and ports. It drives Microsoft's `devtunnel` command. One Node hosts a
private tunnel, the other connects to it, and the app's ports appear on the second machine's
`127.0.0.1`.

The traffic passes through as raw bytes. The host name, HTTPS, cookies, and live reload reach the app
exactly as the browser sent them.

## Use it

Open **Settings > Machines > Dev tunnels** and pick a Node. Set up each side on its own Node.

1. **Sign-in.** Install `devtunnel` if the page asks, then sign in with GitHub or Microsoft. The page
   shows a device code to enter on any device. Both Nodes must use the same account.
2. **Share from this Node**, on the Node that runs the app. Create a tunnel, list the app's ports, and
   choose **Start**. A tunnel made here is private: only the signed-in account can connect to it.
3. **Connect from this Node**, on the machine with the browser. Choose **Connect** on the tunnel. Each
   port it forwards is listed with where it landed.
4. **Host names**, on the same machine. Add each name the browser opens, with `:port` when it isn't
   443. Each name gets four checks, and the page shows how to fix any that fail:
   - **Points here.** The name has to resolve to `127.0.0.1`. On a Mac, **Update hosts file** writes
     every name on the list into `/etc/hosts`. Elsewhere the page gives the line to add.
   - **Port open.** Something has to answer on `127.0.0.1` at that port.
   - **Certificate.** This machine has to trust the app's certificate for that name. When the app sends
     a self-signed certificate for the name, a Mac page shows which one it is and offers **Trust this
     certificate**. Otherwise, add the certificate that signed it to this machine's trusted
     certificates yourself.
   - **App.** A `GET /` with the name as its `Host` header has to answer below 500.

   When all four pass, **Open** opens the site in your browser.

Tick **Start with this Node** or **Connect when this Node starts** to bring a tunnel back after a
restart.

## Ports under 1024 on a Mac

macOS lets an ordinary user listen on a port under 1024 only on every network interface, not on
`127.0.0.1` alone. When `devtunnel connect` lands such a port somewhere else, the plugin starts a small
bridge that listens on the real port on every interface. It hands connections from this machine to the
forwarded port and drops connections from anywhere else.

## What it can and can't do

- On a Mac, it edits the hosts file and the login keychain only when you press the button, and macOS
  asks for your password each time. In the hosts file it touches only its own block, between
  `# acorn-devtunnel begin` and `# acorn-devtunnel end`. Removing every name and pressing **Update
  hosts file** takes the block out.
- It trusts a certificate for websites only, in your login keychain, after fetching it again and
  checking it's the one the page showed. **Stop trusting** takes it out again. Trusting a certificate
  means anyone holding its private key can pose as the sites it names to this Mac, so take it out
  when you're done.
- On Windows and Linux it doesn't edit either. It gives you the exact line or step.
- It changes only tunnels it created. They carry the label `acorn`. Other tunnels on the account are
  listed but left alone.
- It never makes an anonymous tunnel.
- Hosting port 80 or 443 shares the Node's whole web server with anyone signed in to the account, not
  one app. The page warns when a tunnel has either.
- Traffic goes through Microsoft's dev tunnels service. HTTPS stays encrypted end to end, but Microsoft
  sees when you connect and how much data passes.
- Only a paired device can use the plugin's routes. An agent's task credential is refused.

## Permissions

| Permission | Why |
| --- | --- |
| `exec` | Run `devtunnel`, and run `helper.js` for the host name checks and the bridge |
| `dataFolder` | Keep `state.json`: which tunnels start with the Node, the host names, and the pids of running processes |

The worker has no network grant. The checks and the bridge run in `helper.js`, a separate Node process.
When the plugin stops or is turned off, it stops every process it started. After a crash, it ends any
it left running the next time it starts, but only after checking that each saved pid still belongs to
`devtunnel` or the bridge.

## Requirements

`acorn-plugin-sdk` and `acorn-plugin-types` aren't on npm, so `packs/` holds packed copies of both, at
SDK 1.3.0. To move to a newer SDK, pack both from an Acorn checkout with
`pnpm --filter acorn-plugin-sdk pack` and `pnpm --filter acorn-plugin-types pack`, replace the files in
`packs/`, and update the file names in `package.json` and `pnpm-workspace.yaml`. Then run `pnpm install`.

## Build and install

```sh
pnpm install
pnpm check   # types, tests, build
```

The build writes `dist/`, which holds `node.js`, `helper.js`, `client.js`, and a copy of
`acorn-plugin.json`. Install `dist/`, not this folder: in acorn, open **Settings > Plugins >
Installed**, choose **Install…**, and pick the `dist` folder. Install it on every Node that hosts or
connects. **Choose…** picks folders on this computer only, so a remote Node needs its own copy of
`dist/`. A local install is a symlink, so to run a later build, turn the plugin's **Enabled** switch
off and on, or turn on **Development mode** on its **Permissions** tab.

## Limits

- The devtunnel CLI's JSON isn't a published format. The plugin reads it leniently, but a CLI update
  can rename a field it reads.
- The plugin hasn't run against a signed-in account. How it reads `devtunnel host` and
  `devtunnel connect` output, the tunnel list, and the account name is worked out from the CLI's
  help and its signed-out output, so expect a fix or two on first use.
- A port added to a tunnel while it's hosting may need **Stop** and **Start** before it's forwarded.
- The low-port bridge works on macOS only. Linux keeps ports under 1024 from ordinary users on every
  interface, and Windows doesn't restrict them.
- Tested on macOS only. The code runs `tasklist` on Windows and `ps` elsewhere, but nothing is tested
  on Windows or Linux.

## Not included

- Anonymous tunnels, and public `devtunnels.ms` web addresses.
- Editing the hosts file, or trusting certificates, on Windows or Linux.
- Trusting a certificate authority the app doesn't send. Export it from the machine running the app.
- More than one account per Node.
- One page that controls two Nodes at once. Each Node is set up from its own page.
