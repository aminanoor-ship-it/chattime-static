# ChatTime — static edition
https://aminanoor-ship-it.github.io/chattime-static/
A front-end-only version of ChatTime that can be hosted on S3, CloudFront or any static host.
There is **no server and no database**: the app's "backend" (the REST API and the Socket.IO events)
runs inside the visitor's browser and saves to IndexedDB.

## What works
Sign up / log in / log out, password reset (the reset link is shown on screen), profile and photo,
private chats, groups (roles, invite links, pin, mute, archive), replies, edits, deletes, reactions,
read receipts, typing indicators, file/image/voice uploads, search, contacts, blocking, reports,
notifications and the whole admin panel. Four demo contacts (Amina, Brian, Hodan, Kevin) are always
online and answer you. Two tabs of the same browser behave like two people chatting live.

## What it is not
* **Data is per browser.** Two different people on two different computers cannot chat with each other.
* **Not secure.** Anyone can open dev-tools and read or change the data. Do not store real secrets.
* Invite links only work in the browser that created them.
* No email is sent; "Forgot password" shows the link on screen instead.
* To get real multi-user chat, deploy the original Node/Socket.IO/MySQL version.

Demo accounts (password `Demo@1234`): `demo` (user) and `admin` (administrator).
"Reset demo data" = clear this site's data in the browser (dev-tools → Application → Storage → Clear site data).

## Host it (S3 website)
The ready-to-upload site is in `dist/`.

1. S3 → Create bucket (e.g. `chattime-demo-yourname`), untick **Block all public access**.
2. Bucket → Properties → **Static website hosting** → Enable, index document `index.html`.
3. Bucket → Permissions → Bucket policy (replace the name):
   ```json
   { "Version": "2012-10-17", "Statement": [{ "Effect": "Allow", "Principal": "*",
     "Action": "s3:GetObject", "Resource": "arn:aws:s3:::YOUR-BUCKET/*" }] }
   ```
4. Upload the **contents** of `dist/` (not the folder itself), or with the CLI:
   `aws s3 sync dist/ s3://YOUR-BUCKET --delete`
5. Open the *Bucket website endpoint* from the Properties tab.

The S3 endpoint is plain HTTP. Everything works on it, but browsers disable the microphone
(voice notes) and "copy to clipboard" on HTTP. Put **CloudFront** in front (Origin = the S3 website
endpoint, Viewer protocol policy = Redirect HTTP to HTTPS, default root object `index.html`) to get HTTPS.
The app uses `#/` URLs, so no rewrite rules are needed.

## Rebuild
* With Vite (normal): `npm install && npm run build` → `dist/`.
* Without Vite: `npm run build:esbuild` (uses built-in fallbacks for the router and icons if
  `react-router-dom` / `lucide-react` are not installed). The shipped `dist/` was built this way.

## Where things are
* `src/lib/api.js`, `src/lib/socket.js` — replace axios and socket.io-client.
* `src/lib/mock/` — the in-browser backend: `routes.js` (REST API), `services.js` (message and
  conversation rules, ported from the Node server), `hub.js` (live events + presence across tabs),
  `store.js` (IndexedDB), `bots.js`, `seed.js` (demo data).
