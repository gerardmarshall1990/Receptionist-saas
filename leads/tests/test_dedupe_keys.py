from leads_engine.compliance.dedupe import KEY_KINDS, Member, find_duplicates, key_hash, key_kind


def test_key_hash_keeps_kind_and_links_like_tuples() -> None:
    keys = [("phone", "+15125550100"), ("name_postcode", "US", "acme plumbing", "78701"),
            ("domain_city", "acme.com", "US", "TX", "austin"), ("domain_name", "acme.com", "acme")]  # fmt: skip
    for k in keys:
        h = key_hash(k)
        assert key_kind(h) == k[0]
        assert KEY_KINDS.index(k[0]) == h & 3
        assert -(2**63) <= h < 2**63
        assert h == key_hash(k)
    assert len({key_hash(k) for k in keys}) == 4
    a = Member("a", (key_hash(keys[0]),), (1, 3, 0.9, 2, True))
    b = Member("b", (key_hash(keys[0]),), (0, 3, 0.5, 1, False))
    c = Member("c", (key_hash(("phone", "+15125550199")),), (1, 3, 0.9, 2, True))
    dup_of, by_kind = find_duplicates([a, b, c])
    assert dup_of == {"b": "a"}
    assert by_kind == {"phone": 1}
