# UserCloud: reusable sign-in + cloud save

`user-cloud.js` (repo root) is a bundled build of `cloud/user-cloud.src.js`:
Firebase Auth (email/password), Cloud Firestore Lite (one document per user),
and optional Google Analytics (Google signals and ad personalization off).
Firebase JS SDK 13.3.0.

Reuse in another app (e.g. The Way): create a separate Firebase project, publish
`firestore.rules`, add the site to Auth → Authorized domains, then:

```html
<script src="firebase-config.js"></script>   <!-- window.FIREBASE_CONFIG = {...} -->
<script src="user-cloud.js"></script>
<script>
  const cloud = UserCloud.createUserCloud({ firebaseConfig: FIREBASE_CONFIG, appId: 'the-way' });
  cloud.onUser(user => { /* null when signed out */ });
  // save: read-merge-write in a transaction; mergeById merges id-keyed lists by updatedAt + deleted markers
  const merged = await cloud.save(localData, (l, r) => UserCloud.mergeById(l, r, ['habits', 'entries']));
</script>
```

Data model: `users/{uid} = { appId, schema, data: JSON string, updatedAt, device }`.
Each synced item needs `id` and `updatedAt` (ISO); deletions go in `data.deleted[id] = ISO`.

Rebuild:
```
npm i firebase@13.3.0 esbuild
npx esbuild cloud/user-cloud.src.js --bundle --format=iife --minify --target=es2020 --legal-comments=eof --outfile=user-cloud.js
```
