# dataassetregistry.com

The placeholder for the Isle of Man Data Asset Register, until the Register opens on 18 January 2027. Then the domain points at the Register itself and this folder goes.

A customer's site: it lives on the `dataassetregistry.com` branch only and is never merged to main. A plain folder of files, served as it is (no build). The source is in the DAR repository, `dar/web/placeholder`: change it there, run its `sync-assets.mjs`, then copy `index.html` and `static/` here.

A push to the branch deploys it (`.github/workflows/deploy-dataassetregistry-com.yml`); web host B serves it (`.operations/web-hosts/b`).
