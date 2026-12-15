# Web to App server

Paste a website address in the page, and the server builds an installable Android APK.

## Run it with Docker (easiest)

1. Install Docker.
2. In this folder run:

   ```
   docker build -t web-to-app .
   docker run -p 3000:3000 web-to-app
   ```

3. Open http://localhost:3000, fill in the form, and tap **Build APK**.
4. Download the APK and install it on your phone.

The first build is slow because Gradle downloads its libraries. Give the container at least 2 GB of RAM.

## Run it without Docker

You need Node 18+, JDK 17, Gradle 8.7+, and the Android SDK (platform 34, build-tools 34.0.0) with `ANDROID_HOME` set and licenses accepted.

```
npm install
npm start
```

## Put it online

Deploy the Dockerfile to any host that runs containers with 2 GB or more of RAM (a small VPS, Render, Fly.io, Railway). Put it behind HTTPS and set `TRUST_PROXY=1` if a proxy sits in front, so rate limits use the real visitor address.

## Settings (environment variables)

| Name | Default | Meaning |
| --- | --- | --- |
| `PORT` | 3000 | Port to listen on |
| `MAX_BUILDS_PER_HOUR` | 10 | Builds per visitor per hour |
| `MAX_QUEUE` | 10 | Builds allowed to wait at once |
| `TRUST_PROXY` | unset | Set to 1 behind a reverse proxy |

## How it works

1. The page sends the URL, name, package name, color, and icons to `POST /api/build`.
2. The server checks every field, writes an Android project to a temporary folder, and queues a Gradle build. One build runs at a time.
3. The page checks `GET /api/status/:id` every 3 seconds and shows the build log.
4. When the build finishes, `GET /api/apk/:id` downloads the APK. Files are deleted after 30 minutes.

## Before you go public

- APKs are debug-signed. They install fine on phones, but the Play Store needs a release build signed with your own key.
- Anyone can submit any URL. Keep the rate limits, and consider adding a login or a payment step.
- Google may reject Play Store apps that only wrap a website.
