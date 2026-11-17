import re


PARAMETER_NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")


def parse_path_parameters(path: str) -> list[str | None]:
    segments = path.removeprefix("/").split("/")
    if "?" in path or "#" in path or any(not segment for segment in segments):
        raise ValueError("Use nonempty path segments without a query or fragment")

    parameters = [segment[1:] if segment.startswith(":") else None for segment in segments]
    names = [name for name in parameters if name is not None]
    if not names or any(PARAMETER_NAME.fullmatch(name) is None for name in names):
        raise ValueError("Use at least one parameter in the form :name with an ASCII identifier")
    if len(names) != len(set(names)):
        raise ValueError("Parameter names must be unique within the path")
    return parameters
