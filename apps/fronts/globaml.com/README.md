# globaml.com

The GlobAML placeholder page: one static page over an illustrative
transaction network (no real accounts).

These files are the built site and are deployed as they are, by the
`Deploy globaml.com` workflow (dispatch only). `index.html` carries
the page, its styles, the network data and its drawing script.

- Fonts are served from the site (latin subsets, variable): Archivo, Public
  Sans and JetBrains Mono, all under the SIL Open Font License 1.1.
- Page views are counted by our own script, `/stats/count.js`, which the web
  host serves. No cookies, nothing from a third party.
- The nginx site lives in `/etc/nginx/sites-available/globaml.com` on the VM
  (TLS by Let's Encrypt, www redirects to the apex).
