#!/usr/bin/env python3
"""Reads a .usdz with Pixar's own USD library and reports what an iPhone would be handed.

    pip install usd-core        # once; any recent version
    python3 scripts/wall/check-usdz.py file.usdz [more.usdz ...]

For each file: whether USD can open it at all, its units and up axis, what kind of surface it asks for
(wall or floor), every surface's size and where it sits in inches, whether each picture it names is
inside the file, how many tap behaviours it carries and whether everything they point at exists, and
the findings of USD's own validation rules. Exit code 1 if anything is wrong.
"""
import sys
import zipfile

from pxr import Sdf, Usd, UsdGeom, UsdShade, UsdUtils

INCH = 0.0254


def check(path):
    problems = []
    with zipfile.ZipFile(path) as package:
        names = package.namelist()
        for info in package.infolist():
            if info.compress_type != zipfile.ZIP_STORED:
                problems.append(f"{info.filename} is compressed")
            with open(path, "rb") as raw:
                raw.seek(info.header_offset + 26)
                name_length, extra_length = int.from_bytes(raw.read(2), "little"), int.from_bytes(raw.read(2), "little")
            data_at = info.header_offset + 30 + name_length + extra_length
            if data_at % 64:
                problems.append(f"{info.filename} starts at byte {data_at}, not on a 64-byte boundary")
        if package.testzip() is not None:
            problems.append("a checksum in the zip is wrong")
    if not names or not names[0].endswith((".usda", ".usdc", ".usd")):
        problems.append("the first file in the package is not the scene")

    stage = Usd.Stage.Open(path)
    if not stage:
        return problems + ["USD could not open it"]
    print(f"  metres per unit {UsdGeom.GetStageMetersPerUnit(stage)}, up axis {UsdGeom.GetStageUpAxis(stage)}, default prim {stage.GetDefaultPrim().GetPath()}")
    if UsdGeom.GetStageMetersPerUnit(stage) != 1 or UsdGeom.GetStageUpAxis(stage) != "Y":
        problems.append("not in metres with y up")

    for prim in stage.Traverse():
        kind = prim.GetAttribute("preliminary:anchoring:type")
        if kind and kind.Get():
            print(f"  anchoring at {prim.GetPath()}: {kind.Get()}, {prim.GetAttribute('preliminary:planeAnchoring:alignment').Get()}")

    cache = UsdGeom.BBoxCache(Usd.TimeCode.Default(), [UsdGeom.Tokens.default_])
    meshes = [prim for prim in stage.Traverse() if prim.IsA(UsdGeom.Mesh)]
    print(f"  {len(meshes)} surfaces")
    for prim in meshes:
        mesh = UsdGeom.Mesh(prim)
        counts, indices, points = mesh.GetFaceVertexCountsAttr().Get(), mesh.GetFaceVertexIndicesAttr().Get(), mesh.GetPointsAttr().Get()
        if sum(counts) != len(indices) or (indices and max(indices) >= len(points)):
            problems.append(f"{prim.GetPath()}: its triangles do not match its corners")
        st = UsdGeom.PrimvarsAPI(prim).GetPrimvar("st")
        if not st or len(st.Get()) != len(points):
            problems.append(f"{prim.GetPath()}: picture coordinates missing or the wrong number")
        material, _ = UsdShade.MaterialBindingAPI(prim).ComputeBoundMaterial()
        if not material:
            problems.append(f"{prim.GetPath()}: no material reaches it")
        box = cache.ComputeWorldBound(prim).ComputeAlignedRange()
        size = box.GetSize()
        if len(meshes) <= 12:
            low = box.GetMin()
            print(f"    {str(prim.GetParent().GetPath()).split('/Scene/')[-1]:28s} {size[0] / INCH:7.2f} x {size[1] / INCH:6.2f} x {size[2] / INCH:6.2f} in   from ({low[0] / INCH:7.2f}, {low[1] / INCH:6.2f}, {low[2] / INCH:7.2f})   material {material.GetPath().name if material else '-'}")

    for prim in stage.Traverse():
        if prim.GetTypeName() == "Shader":
            asset = prim.GetAttribute("inputs:file")
            if asset and asset.Get():
                inside = asset.Get().path.lstrip("./")
                if inside not in names:
                    problems.append(f"{prim.GetPath()} names {inside}, which is not in the file")

    behaviours = [prim for prim in stage.Traverse() if prim.GetTypeName() == "Preliminary_Behavior"]
    if behaviours:
        targets = 0
        for prim in Usd.PrimRange(stage.GetPseudoRoot()):
            for relationship in prim.GetRelationships():
                if relationship.GetName() in ("affectedObjects", "triggers", "actions"):
                    for target in relationship.GetTargets():
                        targets += 1
                        if not stage.GetPrimAtPath(target):
                            problems.append(f"{prim.GetPath()}.{relationship.GetName()} points at {target}, which is not there")
        taps = sum(1 for prim in stage.Traverse() if prim.GetTypeName() == "Preliminary_Trigger" and prim.GetAttribute("info:id").Get() == "TapGesture")
        print(f"  {len(behaviours)} behaviours ({taps} taps), {targets} things pointed at, all present" if not problems else f"  {len(behaviours)} behaviours")

    # USD's own rules: the .usdz packaging, composition, material bindings, attribute types, shaders.
    try:
        from pxr import UsdValidation  # USD 24.11 and later

        registry = UsdValidation.ValidationRegistry()
        findings = UsdValidation.ValidationContext(registry.GetOrLoadAllValidators()).Validate(stage)
        print(f"  USD's {len(registry.GetAllValidatorMetadata())} validation rules: {len(findings)} findings")
        problems += [f"USD {finding.GetName()}: {finding.GetMessage()}" for finding in findings]
    except ImportError:
        checker = UsdUtils.ComplianceChecker(arkit=True)
        checker.CheckCompliance(path)
        problems += [f"USD: {item}" for item in checker.GetErrors() + checker.GetFailedChecks()]
    return problems


failed = False
for path in sys.argv[1:]:
    print(path)
    found = check(path)
    for problem in found:
        print(f"  PROBLEM: {problem}")
    print("  ok" if not found else f"  {len(found)} problem(s)")
    failed = failed or bool(found)
sys.exit(1 if failed else 0)
