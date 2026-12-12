# Using the app from anywhere (Cloudflare Tunnel)

All the data stays on the office computer. Cloudflare only carries it between that computer and the phones and laptops, over an encrypted link:

```
Worker's phone at the factory ─┐
Owner's phone or laptop ───────┼──►  https://app.your-domain.com  ──►  Cloudflare  ──►  office computer (app + database)
Manager at another site ───────┘
```

When a worker saves an entry, it goes straight into the office computer's database. The owner sees it as soon as their screen reloads.

- **No opening ports.** Nothing on the router changes, and the office computer is not exposed directly. The tunnel is an outgoing link from the computer to Cloudflare.
- **The office computer must stay switched on and online.** If it is off, phones show "Can't reach the Sunrise computer" and nothing can be entered until it is back.

## What you need

1. **A free Cloudflare account.** Sign up at cloudflare.com. Do this yourself, with an email you control.
2. **A domain name on Cloudflare.** For example `sunrisesteel.in`. You can buy one inside Cloudflare (Domain Registration), about ₹800–1,000 a year, or move one you already have to Cloudflare.

## Set it up (about 20 minutes, on the office computer)

### 1. Install cloudflared

Open PowerShell **as administrator** and run:

```powershell
winget install --id Cloudflare.cloudflared
```

### 2. Create the tunnel

In the Cloudflare dashboard:

1. Open **Zero Trust**, then **Networks → Tunnels**. Some accounts call it Connectors.
2. Choose **Create a tunnel**, then **Cloudflared**.
3. Name it `sunrise`.
4. Choose **Windows**. Cloudflare shows a command that starts with `cloudflared.exe service install` followed by a long token.
5. Run that command in the administrator PowerShell. It installs cloudflared as a Windows service, so the tunnel starts by itself every time the computer is switched on. This is the same as the app.

### 3. Point it at the app

Still in the tunnel settings, add a **Public hostname**:

| Field | Value |
|---|---|
| Subdomain | `app` |
| Domain | your domain |
| Type | `HTTPS` |
| URL | `localhost:5443` |
| Additional application settings → TLS → **No TLS Verify** | **On** |

Two settings are easy to get wrong:

- **Use `https://localhost:5443`, not port 5080.** Port 5080 only serves the phone setup page and sends everything else to https.
- **Turn on No TLS Verify.** The office app's certificate is made by its own Sunrise certificate, which Cloudflare doesn't know. The link it skips checking is inside the same computer, so this is safe.

### 4. Tell the app its address

Add this line to the `.env` file in the project folder:

```
PUBLIC_URL=https://app.your-domain.com
```

Then restart the app:

```powershell
npm --prefix server run app:autostart -- --restart
```

**Settings → Phones** now shows the internet address with a QR code to scan.

### 5. Add a second lock (recommended)

The address can be opened by anyone who knows it. The app's own login protects the data, and it locks a username for 10 minutes after 5 wrong passwords. Cloudflare can add a second lock in front of the app, so that strangers never even reach the login page:

1. In Zero Trust open **Access → Applications → Add an application → Self-hosted**.
2. Set the application domain to `app.your-domain.com`.
3. Add a policy: **Allow**, with the rule **Emails** set to the email addresses of everyone who uses the app.
4. Login method: **One-time PIN**.

Now each person first types their email and gets a code once, then logs in to the app as usual. It is free for up to 50 people.

### 6. Check it

On a phone with **Wi-Fi turned off** (mobile data only):

1. Open `https://app.your-domain.com` and log in.
2. Save an entry. It should show on the office computer.
3. Choose **Add to Home screen** in Chrome's menu, so it opens like an app.

## Good to know

- **Leave Cloudflare's speed settings at their defaults.** In particular, don't turn on Rocket Loader. The app already tells browsers what they may cache, and money figures are never cached.
- **Workers at the plant can still use the Wi-Fi address** (`https://<office computer>:5443`). Both addresses reach the same data.
- **Backups are unchanged.** A copy is made a few seconds after every entry and every evening, on this computer and the USB drive. See the Backups part of the README.
- **To stop internet access**, turn off the tunnel in Zero Trust → Networks → Tunnels. Or remove it with `cloudflared service uninstall` in an administrator PowerShell.
