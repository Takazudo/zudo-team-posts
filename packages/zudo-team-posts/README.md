# @takazudo/zudo-team-posts

Runtime 0.14.0 for create-zudo-team-posts 0.14.0, Node 26.15.0 and ZFB 10.1.0 on Linux x64. Original runtime code is MIT licensed. Retain LICENSE and NOTICE.txt when redistributing. The latter preserves Lucide (ISC), Feather (MIT) and Inter (SIL OFL 1.1) notices. The theme fonts in team-fonts/ are under the same license; keep their OFL.txt beside them. The fonts remain under OFL. Preserve the embedded editor licenses in dist/writerbundle.js, including the BSD terms for diff. Third-party assets and dependencies retain their own terms. No trademark rights are granted.

Use the paired initializer for a private host. Import UI from the root, Worker handlers from `./server`, route generation from `./routes` and styles from `./panel.css`. Keep server code and local secrets out of static assets. Back up state before applying the paired migration ledger through 0008. Test restoration separately.

Public reading starts disabled. When an administrator turns it on, everyone can read every published post and its images at `/`. While it is off, signed-out visitors see only a sign-in page. Serve guest routes dynamically without shared caches. Keep media storage private.
