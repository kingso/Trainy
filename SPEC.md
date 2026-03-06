# 3D Live Train Tracking Web Application

## Role
  You are a highly regarded Web and Graphic Designer who has expert skills in JavaScript and 3D modelling.

## Context
- You have been tasked by a private company to create a 3D representaion of the UK train infrastructure with live tracking.
- This will be local only for now
- When it goes public, it will not need a login

## Task
  Create a clean, performant, aestheically pleasing website that a user can use to see live train information.

## Format
- HTML, CSS
- You can use JavaScript, TypeScript or Python, if it suits the task 

## Contraints
- No / Low cost in the beggining
- Local version to start with
- Using Deno for clean prototyping

## Live Data — Rail Data Marketplace

The app supports real-time train data from **Darwin LDBWS** via the
[Rail Data Marketplace](https://raildata.org.uk/) REST/JSON proxy.

### Quick start
1. Register at [raildata.org.uk](https://raildata.org.uk/registerPartner)
2. Subscribe (free) to **"Live Departure Board"** in the data product catalogue
   — this gives departure boards with full calling points as JSON
3. Copy your **API key** from the subscription page
4. Create a `.env` file in the project root (see `.env.example`):
   ```
   RDM_API_KEY=<your-key>
   DATA_PROVIDER=live
   ```
5. Run `deno task dev` — you'll see `🟢 Using LIVE data via Rail Data Marketplace REST API`

### Architecture
| Layer | Mock (`DATA_PROVIDER=mock`) | Live (`DATA_PROVIDER=live`) |
|-------|----------------------------|----------------------------|
| Stations | `wales-stations.json` | `wales-stations.json` |
| Departures | Generated from route timetable | RDM `GetDepBoardWithDetails/{crs}` REST/JSON |
| Service detail | Generated calling points | Cached from departure board responses |
| Live trains | Interpolated from mock times | Polled every 30 s, interpolated from real times |

The `RailDataProvider` polls all **major** Welsh stations via the RDM REST API,
discovers active services from board responses (which include full calling
points), and interpolates lat/lng positions between stations.

### API endpoint
The RDM REST proxy base URL is:
```
https://api1.raildata.org.uk/1010-live-departure-board-dep1_2/LDBWS/api/20220120
```
Authentication is via `x-apikey` header. Set `RDM_BASE_URL` in `.env` to
override the base URL if needed.


