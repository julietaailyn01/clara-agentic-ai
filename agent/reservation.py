from threading import Event, Thread, Lock


class Reservation:
    def __init__(self, exchange, api, token, job, kind, interval=45):
        self.stop = Event()
        self.lock = Lock()
        payload = {"kind": kind, "id": job["id"], "lease": job["lease"]}

        if job.get("project"):
            payload["project"] = job["project"]

        def pulse():
            while not self.stop.wait(interval):
                try:
                    with self.lock:
                        if not self.stop.is_set():
                            exchange(api + "/api/agent/renew", payload, token, timeout=8)
                except (OSError, ValueError):
                    print("No se pudo renovar la reserva.", flush=True)

        self.thread = Thread(target=pulse, daemon=True)

    def __enter__(self):
        self.thread.start()
        return self

    def __exit__(self, *args):
        self.stop.set()
        self.thread.join()
