# globaml.com

The GlobAML site: a home page over an illustrative
transaction network (no real accounts), and one page for each way of working
together, `transaction-monitoring/` and `federated-intelligence/`, which share
`pages.css`. The pages name no bank and no database product.

These files are the built site and are deployed as they are, by the
`Deploy globaml.com` workflow (dispatch only). `index.html` carries
the home page, its styles, the network data and its drawing script.

- Fonts are served from the site (latin subsets, variable): Archivo, Public
  Sans and JetBrains Mono, all under the SIL Open Font License 1.1.
- Page views are counted by our own script, `/stats/count.js`, which the web
  host serves. No cookies, nothing from a third party.
- The nginx site lives in `/etc/nginx/sites-available/globaml.com` on the VM
  (TLS by Let's Encrypt, www redirects to the apex).
