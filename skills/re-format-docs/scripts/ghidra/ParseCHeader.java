// Parse a C header the way Ghidra's "Parse C Source" does (preprocessor included), into the
// current program, and print each struct's size and member offsets and each enum's values.
//   args: <header.h> [<include dir>]
// Types from <stdint.h> and <stddef.h> come from Ghidra's generic_clib_64 archive, so the
// header needs no system include path.
// @category RE-docs
import ghidra.app.script.GhidraScript;
import ghidra.app.util.cparser.C.CParserUtils;
import ghidra.framework.Application;
import ghidra.program.model.data.*;
import java.io.File;
import java.util.*;

public class ParseCHeader extends GhidraScript {
    @Override
    public void run() throws Exception {
        String[] a = getScriptArgs();
        File header = new File(a[0]);
        String inc = a.length > 1 ? a[1] : header.getAbsoluteFile().getParent();
        File gdt = Application.getModuleDataFile("Base", "typeinfo/generic/generic_clib_64.gdt").getFile(false);
        FileDataTypeManager clib = FileDataTypeManager.openFileArchive(gdt, false);
        DataTypeManager dtm = currentProgram.getDataTypeManager();
        int tx = currentProgram.startTransaction("parse");
        try {
            CParserUtils.CParseResults r = CParserUtils.parseHeaderFiles(new DataTypeManager[] { clib },
                new String[] { header.getAbsolutePath() }, new String[] { inc },
                new String[] { "-D_WIN64", "-D__x86_64__" }, dtm, monitor);
            println("PARSE successful=" + r.successful());
            if (!r.successful()) println("PARSE messages: " + r.cppParseMessages() + " " + r.cParseMessages());
            List<String> out = new ArrayList<>();
            String cat = "/" + header.getName();
            for (Iterator<Structure> it = dtm.getAllStructures(); it.hasNext();) {
                Structure s = it.next();
                if (!s.getCategoryPath().getPath().equals(cat)) continue;
                StringBuilder b = new StringBuilder("STRUCT " + s.getName() + " size=0x" + Integer.toHexString(s.getLength()));
                for (DataTypeComponent c : s.getDefinedComponents())
                    b.append(" ").append(c.getFieldName()).append("@0x").append(Integer.toHexString(c.getOffset()));
                out.add(b.toString());
            }
            Iterator<DataType> all = dtm.getAllDataTypes();
            while (all.hasNext()) {
                DataType d = all.next();
                if (d instanceof ghidra.program.model.data.Enum e && d.getCategoryPath().getPath().equals(cat))
                    out.add("ENUM " + e.getName() + " " + Arrays.toString(e.getNames()));
            }
            Collections.sort(out);
            out.forEach(this::println);
        } finally {
            currentProgram.endTransaction(tx, true);
            clib.close();
        }
    }
}
