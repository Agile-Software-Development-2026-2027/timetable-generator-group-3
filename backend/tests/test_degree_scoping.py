"""KAN-60: a director cannot reach a degree they do not manage."""
import uuid

import pytest
from sqlalchemy import select

from app.models import AppUser, Degree, Semester, Year, director_degree


@pytest.fixture()
def outsider(auth_client, course):
    """A director who manages another degree, not the one of `course`."""
    return auth_client("director")


@pytest.mark.parametrize(
    "method,path",
    [
        ("get", "/timetable/preflight?degree_id={degree}"),
        ("get", "/timetable/publication?degree_id={degree}"),
        ("post", "/timetable/publish?degree_id={degree}"),
        ("get", "/timetable/export/csv?degree_id={degree}"),
        ("get", "/timetable/sessions?degree_id={degree}"),
        ("delete", "/timetable/sessions?degree_id={degree}"),
        ("get", "/degrees/{degree}"),
        ("get", "/courses?degree_id={degree}"),
    ],
)
def test_director_gets_403_for_a_degree_they_do_not_manage(outsider, course, method, path):
    response = getattr(outsider, method)(path.format(degree=course.degree_id))

    assert response.status_code == 403, response.text
    assert response.json()["detail"] == "You do not have access to this degree."


def test_director_cannot_generate_for_a_degree_they_do_not_manage(outsider, course):
    response = outsider.post("/timetable/generate", json={"degree_id": course.degree_id})

    assert response.status_code == 403, response.text


def test_director_can_reach_the_degrees_they_manage(auth_client, course):
    director = auth_client("director", degree_ids=[course.degree_id])

    assert director.get(f"/timetable/publication?degree_id={course.degree_id}").status_code == 200
    assert director.get(f"/timetable/export/csv?degree_id={course.degree_id}").status_code == 200
    assert director.get(f"/timetable/preflight?degree_id={course.degree_id}").status_code == 200


def test_missing_degree_is_still_404(outsider):
    assert outsider.get("/timetable/publication?degree_id=99999").status_code == 404
    assert outsider.post("/timetable/generate", json={"degree_id": 99999}).status_code == 404


def _other_degree(session, name="Mathematics"):
    degree = Degree(name=name, years=[Year(number=1, semesters=[Semester(number=1)])])
    session.add(degree)
    session.commit()
    return degree


def _links(session, user_id):
    rows = session.execute(
        select(director_degree.c.degree_id).where(director_degree.c.user_id == user_id)
    )
    return sorted(row.degree_id for row in rows)


def test_director_cannot_grant_themselves_a_degree_they_do_not_manage(auth_client, session, course):
    other = _other_degree(session)
    director = auth_client("director", degree_ids=[course.degree_id])

    response = director.put(
        f"/users/{director.user_id}/degrees",
        json={"degree_ids": [course.degree_id, other.id]},
    )

    assert response.status_code == 403
    assert response.json()["detail"] == "You can only assign degrees you manage."
    session.expire_all()
    assert _links(session, director.user_id) == [course.degree_id]


def test_director_shares_a_degree_without_touching_the_others(auth_client, session, course):
    other = _other_degree(session)
    colleague = AppUser(id=uuid.uuid4(), role="director")
    colleague.degrees = [session.get(Degree, other.id)]
    session.add(colleague)
    session.commit()
    director = auth_client("director", degree_ids=[course.degree_id])

    response = director.put(
        f"/users/{colleague.id}/degrees", json={"degree_ids": [course.degree_id]}
    )

    assert response.status_code == 200, response.text
    # The colleague keeps Mathematics, which this director does not manage.
    assert sorted(response.json()["degree_ids"]) == sorted([other.id, course.degree_id])
    session.expire_all()
    assert _links(session, colleague.id) == sorted([other.id, course.degree_id])
