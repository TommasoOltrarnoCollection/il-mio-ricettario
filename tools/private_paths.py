"""Resolve a private output location independently of the caller's working directory."""
import sys
from pathlib import Path


def private_path(value) -> Path:
    path = Path(value).expanduser().resolve()
    checkout = Path(__file__).resolve().parents[1]
    if path.is_relative_to(checkout) or any((parent / ".git").exists()
                                            for parent in (path, *path.parents)):
        raise ValueError("private path must be outside a repository checkout")
    return path


if __name__ == "__main__":
    try:
        print(private_path(sys.argv[1]))
    except ValueError as exc:
        sys.exit(str(exc))
