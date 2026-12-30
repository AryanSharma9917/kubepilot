from types import SimpleNamespace as Item

import pytest

from agent.tools.kubernetes.client import KubernetesPythonClient


def _owner(kind: str, uid: str) -> Item:
    return Item(kind=kind, uid=uid)


@pytest.mark.anyio
async def test_in_cluster_inspection_uses_owner_chain_and_disables_logs() -> None:
    deployment = Item(
        metadata=Item(uid="deployment-uid"),
        spec=Item(selector=Item(match_labels={"app": "checkout"})),
    )
    owned_rs = Item(
        metadata=Item(uid="rs-owned", owner_references=[_owner("Deployment", "deployment-uid")])
    )
    other_rs = Item(metadata=Item(uid="rs-other", owner_references=[_owner("Deployment", "other")]))
    owned_pod = Item(
        metadata=Item(uid="pod-owned", owner_references=[_owner("ReplicaSet", "rs-owned")])
    )
    other_pod = Item(
        metadata=Item(uid="pod-other", owner_references=[_owner("ReplicaSet", "rs-other")])
    )
    adapter = object.__new__(KubernetesPythonClient)
    adapter._mode = "in_cluster"
    adapter._apps = Item(
        read_namespaced_deployment=lambda **kwargs: deployment,
        list_namespaced_replica_set=lambda **kwargs: Item(items=[owned_rs, other_rs]),
    )
    adapter._core = Item(list_namespaced_pod=lambda **kwargs: Item(items=[owned_pod, other_pod]))

    assert adapter._owned_pods("payments", "checkout") == (owned_pod,)
    assert await adapter.list_logs_for_deployment("payments", "checkout") == ()
