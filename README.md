# Elyaro demo

Interactive demo of Elyaro, a tool that finds wasted energy in a building from one electricity meter.
Live: https://aienergy.rufatjabra.me

- `index.html`: project page (English and Azerbaijani)
- `app/`: the web application (interface in Azerbaijani) with a 3D twin of the building
- `app/demo/`: results calculated once by the Python analysis for a **synthetic** building
- `app/static-api.js`: answers the application's requests in the browser, so no server is needed

The data is synthetic. Eight waste periods were hidden in it and the detector found all eight. No data of a real building is included.

Run locally: `python -m http.server 8080`, then open http://127.0.0.1:8080
Test: `node --test tests/*.mjs`

Made by Theta, a team of four, for the Energy AI Hackathon (Baku, December 2026).
