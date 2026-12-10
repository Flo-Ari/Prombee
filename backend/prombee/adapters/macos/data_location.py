"""Keep signed application bundles immutable; prompt once for the data directory."""
import json
from pathlib import Path
from ..data_location import writable_folder
from ..storage import atomic_write


def resolve_mac_data(explicit=None, choose=None, *, settings=None):
    settings=Path(settings) if settings else Path.home()/'Library/Application Support/Prombee'
    record=settings/'data-location.json'
    if explicit:return writable_folder(Path(explicit).expanduser())
    try:
        path=Path(json.loads(record.read_text(encoding='utf-8'))['path'])
        if path.is_absolute() and path.is_dir():return writable_folder(path)
    except (OSError,ValueError,KeyError,TypeError):pass
    if not choose:raise ValueError('请选择提示蜂数据保存位置')
    selected=choose()
    if not selected:return None
    path=writable_folder(selected)
    settings.mkdir(parents=True,exist_ok=True)
    atomic_write(record,json.dumps({'path':str(path)},ensure_ascii=False))
    return path
