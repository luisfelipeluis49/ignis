# M7 formats (approved: D-053, D-054, D-055, D-058, D-061)

All under `/v1`; ids are UUIDs.

```text
POST /rooms                (admin) { name } → Room                                   201
GET  /rooms                (admin) → { items: [Room] }
PATCH /rooms/{id}          (admin) { name?, profile?, interpreter_allowed?, greeting_on? } → Room
Room = { room_id, name, profile, interpreter_allowed, greeting_on, join_code, device_id }   device_id null until paired

POST /devices/room/pair    (admin) { room_id, pairing_code } → { device_id }          201
POST /devices/room/token   (no bearer) { serial, secret } → { device_token, room_id } | 404 until paired
DELETE /devices/{id}       (admin) → 204

POST /sessions             with a device token: { mode: "meeting" } → { session_id, stream_url, meeting_id, profile }
POST /rooms/{join_code}/join  {} → { session_id, stream_url, meeting_id, profile }    409 no_active_meeting

POST /company/guests       (any member) { email, display_name, native_language, learning_language } → { user_id }  201
Role                       = admin | member | guest

GET    /me/voiceprint      → { enrolled, consent_at, delete_after }                  (null when not enrolled)
POST   /me/voiceprint      { consent_text_version } → { session_id, stream_url }       (session mode voice_enrol)
DELETE /me/voiceprint      → 204
Session mode               = meeting | practice | voice_enrol

Socket, client → server    { type: "seat.claim" }
Socket, event              seat.state { bound: boolean, angle_deg: number | null }      to that person only
AudioSource                = mic | system | room        (binary source 0x03, already defined)
```

Phones that only listen send `session.start` with `sources: []`.

## Admission (D-067)

```text
POST /rooms/{join_code}/join {}   waits up to 30 s for the room to admit → reply as above, or 403 not_admitted
event to the device socket        join.requested { count }          phones waiting
device → server                   { type: "join.accept" }           admits every phone waiting at that moment
```
