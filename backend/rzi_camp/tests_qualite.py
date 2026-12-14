"""Règles du projet vérifiées AUTOMATIQUEMENT (CI + hook avant chaque push). Chacune correspond à un bug
réellement rencontré (CLAUDE.md, JOURNAL-ERREURS.md) : corriger le code plutôt que la règle."""
import ast
import re
from pathlib import Path

from django.test import SimpleTestCase

RACINE = Path(__file__).resolve().parent.parent


def _sources():
    for p in sorted(RACINE.rglob("*.py")):
        if "migrations" in p.parts or "venv" in p.parts or "site-packages" in p.parts:
            continue
        yield p, p.read_text(encoding="utf-8")


class ReglesProjetTests(SimpleTestCase):
    def test_pas_de_methode_ecrite_deux_fois(self):
        """La 2e définition écrase la 1re SANS erreur (02/12/2026 : RepasLogViewSet.get_queryset en double,
        la version active montrait les repas d'un homonyme)."""
        doublons = []
        for p, txt in _sources():
            def verifier(corps, ctx):
                vus = {}
                for n in corps:
                    if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                        decos = [ast.unparse(d) for d in getattr(n, "decorator_list", [])]
                        if not any(d.endswith((".setter", ".deleter")) or "overload" in d for d in decos):
                            if n.name in vus:
                                doublons.append(f"{p.relative_to(RACINE)}:{n.lineno} {ctx}{n.name} (déjà l.{vus[n.name]})")
                            vus[n.name] = n.lineno
                    if isinstance(n, ast.ClassDef):
                        verifier(n.body, n.name + ".")
            verifier(ast.parse(txt).body, "")
        self.assertEqual(doublons, [])

    def test_api_view_colle_a_sa_fonction(self):
        """Une ligne vide entre @api_view et def : request.data n'existe plus → 500 (custom_login)."""
        fautes = []
        for p, txt in _sources():
            for m in re.finditer(r"^[ \t]*@api_view\(.*\)[ \t]*\n[ \t]*\n", txt, flags=re.M):
                fautes.append(f"{p.relative_to(RACINE)}:{txt[:m.start()].count(chr(10)) + 1}")
        self.assertEqual(fautes, [])

    def test_pas_de_bulk_create_de_notifications(self):
        """bulk_create ne déclenche pas les signaux : ni push sur le téléphone, ni copie WhatsApp."""
        fautes = [f"{p.relative_to(RACINE)}" for p, txt in _sources()
                  if "tests" not in p.name and re.search(r"SimpleNotification\.objects\.bulk_create", txt)]
        self.assertEqual(fautes, [])

    def test_pas_d_erreur_avalee_en_silence(self):
        """Revue du 14/12/2026 : « except Exception: pass » cachait de vrais échecs (voyage individuel annoncé
        « créé » alors qu'il ne l'était pas, comptes non créés à l'import CSV). Non bloquant = journaliser
        (logger.warning(..., exc_info=True)), jamais se taire. Exception voulue listée avec sa raison."""
        permis = {
            "accounts/surveillance.py",   # compteur des erreurs 500 : appelé PENDANT le traitement d'une erreur
        }
        motif = re.compile(r"^\s*except Exception(?: as \w+)?:\s*\n\s*pass\s*$", re.M)
        fautes = [f"{p.relative_to(RACINE)}" for p, txt in _sources()
                  if "tests" not in p.name and not p.name.startswith("test")
                  and p.relative_to(RACINE).as_posix() not in permis and motif.search(txt)]
        self.assertEqual(fautes, [], "remplacer pass par logger.warning(\"…\", exc_info=True)")

    def test_planificateur_jamais_lance_pendant_les_tests(self):
        """Importer asgi.py (tests_cors) lançait la boucle de tâches dans le processus de test : elle faisait
        partir des voyageurs sur la base de test au passage de la minute (test de convoi instable)."""
        import threading
        import rzi_camp.asgi as asgi
        self.assertFalse(asgi.PLANIFICATEUR_ACTIF)
        self.assertNotIn("planificateur", [t.name for t in threading.enumerate()])

    def test_planificateur_lance_les_taches_quotidiennes_et_journalise(self):
        """verifier_departs_residence n'était lancé que par une crontab jamais posée sur le serveur, et toute
        tâche en panne était ignorée sans trace (`except Exception: pass`) — 03/12/2026."""
        import inspect
        import rzi_camp.asgi as asgi
        src = inspect.getsource(asgi._boucle_planificateur)
        self.assertIn("verifier_departs_residence", src)
        self.assertNotRegex(src, r"except Exception:\s*\n\s*pass\b")

    def test_limite_de_requetes_simultanees(self):
        """Test de charge 400 utilisateurs (04/12/2026) : sans plafond, PostgreSQL refusait des connexions
        (« too many clients ») → erreurs 500. Au plus N requêtes à la fois, les autres attendent."""
        import asyncio
        from rzi_camp.asgi import LimiteRequetesSimultanees
        en_cours = {"n": 0, "max": 0}

        async def appli(scope, receive, send):
            en_cours["n"] += 1; en_cours["max"] = max(en_cours["max"], en_cours["n"])
            await asyncio.sleep(0.01)
            en_cours["n"] -= 1

        lim = LimiteRequetesSimultanees(appli, n=3)

        async def tout():
            await asyncio.gather(*[lim({"type": "http"}, None, None) for _ in range(20)])
        asyncio.run(tout())
        self.assertEqual(en_cours["max"], 3)

    def test_traduction_rapport_rapide_sur_une_longue_page(self):
        """04/12/2026 : un motif « (.+?) … » essayait chaque position d'un rapport d'une seule ligne
        de ~40 000 caractères → aperçu des rapports à 8 s. Doit rester quasi instantané."""
        import time
        from accounts.traduction_rapport import en_anglais
        page = "<div>" + "<td>Chambres occupées</td><td>42</td>" * 1200 + "<li>Resto A n&#x27;a aucun superviseur affecté — personne ne peut y scanner.</li></div>"
        t = time.time()
        sortie = en_anglais(page)
        self.assertLess(time.time() - t, 1.0)
        self.assertIn("Resto A has no supervisor assigned", sortie)
